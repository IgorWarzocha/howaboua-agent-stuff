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
import { answered } from "@earendil-works/pi-roam/v1/worker/harness";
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
							other.trim() || "User asked for rephrase, split, or follow-up.",
						],
			...(comment?.trim() ? { comment: comment.trim() } : {}),
		}),
	);
	return { kind, id, responses };
}

export async function waitForAnswer(
	input: AskInput,
	api: ToolExecutionApi,
	context: Context,
) {
	const request =
		typeof api.checkpoint === "string"
			? (api.checkpoint as RequestId)
			: (await raiseAsAgents(AskRequest, { input, why: "" }, context)).request;
	// Hand the receipt to Durable before another cancellable operation. An
	// answer that arrived before the park wakes it as soon as it commits.
	if (api.checkpoint !== undefined) {
		const signal = await api.readSignal(RequestSettled, request, context);
		if (signal?.kind === "value")
			return answered(result(input, request, signal.value));
	}
	return {
		kind: "sleep" as const,
		signals: [RequestSettled.key(request)],
		checkpoint: request,
	};
}

export async function withdraw(api: ToolExecutionApi, context: Context) {
	if (typeof api.checkpoint !== "string") return;
	const request = api.checkpoint as RequestId;
	await chord(async (ctx) => {
		const worker = ctx.principal;
		if (worker?.kind !== "worker")
			throw new Error("Only the asking worker can withdraw.");
		const writes = await ctx.get(SessionRequestWrites, {
			session: worker.session,
		});
		await writes.withdraw({ request }, ctx);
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
			{ input: { input, caller, conversationId, callId } },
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
			return runtime.commit(async (tx) => {
				await tx.signal(caller, Raised, "receipt", receipt);
				return {
					status: "sleeping",
					signals: [RequestSettled.key(receipt.request)],
					checkpoint: { phase: "reply", request: receipt.request },
				};
			}, context);
		},
		reply: async (task, runtime, context) => {
			const { request } = task.state.checkpoint;
			const signal = await runtime.readSignal(RequestSettled, request, context);
			if (signal?.kind !== "value") throw new Error("Missing Ask settlement.");
			const { input, conversationId } = task.input;
			const target = await runtime.conversation(conversationId, context);
			const text =
				"Ask reply (JSON): " +
				JSON.stringify({
					...result(input, request, signal.value),
					titles: input.prompts.map((p) => p.title),
				});
			return runtime.commit(async (tx) => {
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
	abort: (_task, runtime, context) =>
		runtime.commit(
			() => ({ status: "terminal", outcome: { status: "aborted" } }),
			context,
		),
});

export async function steer(
	input: AskInput,
	api: ToolExecutionApi,
	context: Context,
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
			conversationId: api.conversationId,
			callId: api.callId,
		},
		{ key: "steer", ownership: { kind: "conversation" }, background: true },
		context,
	);
	return { kind: "sleep" as const, signals: [Raised.key("receipt")] };
}
