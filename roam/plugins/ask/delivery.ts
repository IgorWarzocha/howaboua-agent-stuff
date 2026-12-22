import {
	checkValue,
	type Context,
	type JsonObject,
	obj,
	type RequestId,
	SessionRequestReceipt,
	SessionRequestWrites,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { inputDraft } from "@earendil-works/pi-roam/v1/harness";
import {
	chord,
	type ConversationId,
	defineSignal,
	defineTask,
	raiseAsAgents,
	RequestSettled,
	type RequestSettledValue,
	type TaskId,
	type ToolExecutionApi,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	type OpenHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	forget,
	notify,
	type Supervisor,
	SupervisorReply,
} from "./supervision.ts";
import { askPlugin } from "./plugin.ts";
import {
	type Answer,
	askAnswer,
	type AskInput,
	AskRequest,
} from "./request.ts";

function result(
	input: AskInput,
	id: RequestId,
	value: RequestSettledValue,
	fromMain = false,
): JsonObject {
	const kind = input.handoff ? "handoff" : "prompt";
	if (value.status !== "resolved")
		return {
			kind,
			id,
			status: value.status,
			dismissed: value.status === "declined",
		};
	if (checkValue(askAnswer, value.result) !== undefined)
		throw new Error("Invalid Ask settlement.");
	const answer = value.result as Answer;
	const responses = answer.responses.map(
		({ selections, other, comment }, index) => ({
			id: "p" + (index + 1),
			selections:
				other === undefined
					? selections
					: [
							...selections,
							other.trim() ||
								(fromMain ? "Main agent" : "User") +
									" asked for rephrase, split, or follow-up.",
						],
			...(comment?.trim() ? { comment: comment.trim() } : {}),
		}),
	);
	return { kind, id, responses, ...(fromMain ? { answeredBy: "main" } : {}) };
}

async function settlement(
	input: AskInput,
	request: RequestId,
	owner: Pick<ToolExecutionApi, "readSignal">,
	context: Context,
) {
	const native = await owner.readSignal(RequestSettled, request, context);
	if (native?.kind === "value" && native.value.status !== "closed")
		return result(input, request, native.value);
	const reply = await owner.readSignal(SupervisorReply, request, context);
	if (reply?.kind === "value") {
		// The server arbitrates with Inbox. If a person won, park for their actual answer.
		if (
			native?.kind === "value" ||
			(await withdrawRequest(request, context)).status === "closed"
		)
			return result(
				input,
				request,
				{ status: "resolved", result: reply.value },
				true,
			);
	} else if (native?.kind === "value")
		return result(input, request, native.value);
}

export async function waitForAnswer(
	input: AskInput,
	api: ToolExecutionApi,
	context: Context,
	route: Supervisor | undefined,
	open: OpenHarness | undefined,
) {
	const request =
		typeof api.checkpoint === "string"
			? (api.checkpoint as RequestId)
			: (await raiseAsAgents(AskRequest, { input, why: "" }, context)).request;
	// Hand the receipt to Durable before another cancellable operation. An
	// answer that arrived before the park wakes it as soon as it commits.
	if (api.checkpoint === undefined && route)
		return { kind: "sleep" as const, until: api.now(), checkpoint: request };
	let notified = false;
	if (api.checkpoint !== undefined) {
		const answer = await settlement(input, request, api, context);
		if (answer) {
			await api.commit((tx) => forget(tx, request), context);
			return answered(answer);
		}
		if (route && api.wake?.reason === "time") {
			const main = await open?.durable.conversation(route.main, context);
			if (main) {
				await api.commit(
					(tx) =>
						notify(tx, main, {
							agent: route.agent,
							id: request,
							task: api.taskId,
							input,
							delivery: "wait",
						}),
					context,
				);
				notified = true;
			}
		}
	}
	return {
		kind: "sleep" as const,
		signals: notified
			? [RequestSettled.key(request), SupervisorReply.key(request)]
			: [RequestSettled.key(request)],
		checkpoint: request,
	};
}

export async function withdraw(api: ToolExecutionApi, context: Context) {
	if (typeof api.checkpoint !== "string") return;
	const request = api.checkpoint as RequestId;
	await api.commit((tx) => forget(tx, request), context);
	await withdrawRequest(request, context);
}

async function withdrawRequest(request: RequestId, context: Context) {
	return chord(async (ctx) => {
		const worker = ctx.principal;
		if (worker?.kind !== "worker")
			throw new Error("Only the asking worker can withdraw.");
		const writes = await ctx.get(SessionRequestWrites, {
			session: worker.session,
		});
		return writes.withdraw({ request }, ctx);
	}, context);
}

// Roam's default notice for plugin requests carries status only. Let a background
// task receive the actual settlement and admit it atomically into its conversation.
const Raised = defineSignal({
	name: askPlugin.id("raised"),
	version: 1,
	schema: union([SessionRequestReceipt, obj({ error: str() })]),
});
type SteeringInput = {
	route?: Supervisor;
	input: AskInput;
	caller: TaskId;
	conversationId: ConversationId;
	callId: string;
};
type SteeringState =
	| { phase: "raise" }
	| { phase: "reply"; request: RequestId };
export const Steering = defineTask<SteeringInput, SteeringState, null>({
	name: askPlugin.id("steering"),
	version: 1,
	initial: () => ({ phase: "raise" }),
	phases: {
		raise: async (
			{ input: { input, caller, conversationId, callId, route } },
			runtime,
			context,
		) => {
			let receipt: SessionRequestReceipt;
			try {
				receipt = await raiseAsAgents(
					AskRequest,
					{ input, why: "" },
					withRequestInvocation(
						{ conversationId, callId, taskId: runtime.taskId },
						context,
					),
				);
			} catch (error) {
				context.abortSignal?.throwIfAborted();
				return runtime.commit(async (tx) => {
					await tx.signal(caller, Raised, "receipt", { error: String(error) });
					return {
						status: "terminal",
						outcome: { status: "completed", result: null },
					};
				}, context);
			}
			// Signal and admission each require a fresh transaction. Save the
			// receipt first, then notify main on entry to the reply phase.
			return runtime.commit(async (tx) => {
				await tx.signal(caller, Raised, "receipt", receipt);
				if (route)
					return {
						status: "running",
						checkpoint: { phase: "reply", request: receipt.request },
					};
				return {
					status: "sleeping",
					signals: [RequestSettled.key(receipt.request)],
					checkpoint: { phase: "reply", request: receipt.request },
				};
			}, context);
		},
		reply: async (task, runtime, context) => {
			const { request } = task.state.checkpoint;
			const { input, conversationId, route } = task.input;
			const answer = await settlement(input, request, runtime, context);
			if (!answer) {
				const main =
					route &&
					!task.state.wake &&
					(await runtime.conversation(route.main, context));
				return runtime.commit(async (tx) => {
					if (main && route)
						await notify(tx, main, {
							id: request,
							agent: route.agent,
							task: runtime.taskId,
							input,
							delivery: "steer",
						});
					return {
						status: "sleeping",
						signals: main
							? [RequestSettled.key(request), SupervisorReply.key(request)]
							: [RequestSettled.key(request)],
						checkpoint: task.state.checkpoint,
					};
				}, context);
			}
			const target = await runtime.conversation(conversationId, context);
			const text =
				"Ask reply (JSON): " +
				JSON.stringify({
					...answer,
					titles: input.prompts.map((p) => p.title),
				});
			return runtime.commit(async (tx) => {
				await forget(tx, request);
				await target?.admit(tx, {
					...inputDraft(
						{ kind: "plugin", plugin: askPlugin.name, name: "Ask" },
						text,
						[],
					),
					whenBusy: "steer",
					requestId: "ask:" + request,
				});
				return {
					status: "terminal",
					outcome: { status: "completed", result: null },
				};
			}, context);
		},
	},
	abort: async (task, runtime, context) => {
		const state = task.state.checkpoint;
		if (state.phase === "reply") await withdrawRequest(state.request, context);
		return runtime.commit(async (tx) => {
			if (state.phase === "reply") await forget(tx, state.request);
			return { status: "terminal", outcome: { status: "aborted" } };
		}, context);
	},
});

export async function steer(
	input: AskInput,
	api: ToolExecutionApi,
	context: Context,
	route: Supervisor | undefined,
) {
	const signal = await api.readSignal(Raised, "receipt", context);
	if (signal?.kind === "value") {
		if ("error" in signal.value) throw new Error(signal.value.error);
		return answered({
			kind: "prompt",
			pending: true,
			id: signal.value.request,
		});
	}
	await api.createTask(
		Steering,
		{
			input,
			caller: api.taskId,
			...(route ? { route } : {}),
			conversationId: api.conversationId,
			callId: api.callId,
		},
		{ key: "steer", ownership: { kind: "conversation" }, background: true },
		context,
	);
	return { kind: "sleep" as const, signals: [Raised.key("receipt")] };
}
