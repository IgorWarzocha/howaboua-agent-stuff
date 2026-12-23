import {
	BACKGROUND_CONTEXT,
	contribute,
	defineFacet,
	type JsonValue,
	map,
	obj,
	type RequestId,
	str,
	unknown,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	AgentDoc,
	hook,
	raiseAsAgents,
	recordUsage,
	RequestSettled,
	type RequestSettledValue,
	ToolTask,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	answered,
	defineTool,
	type OpenHarness,
	SessionHarness,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	ApprovalRequest,
	GuardianKind,
	MAX_SHOWN,
	type Reviewer,
	type Rule,
} from "./contract.ts";
import { actionFor, callText, CHECK_SHELL, realCall } from "./matching.ts";
import { guardianPlugin } from "./plugin.ts";
import { PccShellChecks } from "./shared/shell-check.ts";
import { historyOf, review, type Verdict } from "./review.ts";

/** What a call was asked about: a yes counts for exactly this. */
type Asked = { readonly request: RequestId; readonly text: string };
const ASKED = guardianPlugin.id("asked");
const REVIEWED = guardianPlugin.id("reviewed");

export default defineFacet((host, self) => {
	let open: OpenHarness | undefined;
	let current: readonly Rule[] = [];
	contribute(host, guardianPlugin.id("harness"), (part) => {
		part.on(part.registry(SessionHarness), (snap) => {
			open = snap.kind === "value" ? snap.value : undefined;
		});
	});
	contribute(host, guardianPlugin.id("pcc-shell"), (part) => {
		part.contribute(PccShellChecks, {
			tool: CHECK_SHELL,
			applies: (name, input) =>
				actionFor(current, { name, arguments: input }) !== undefined,
		});
	});
	// Rules set further up apply too, so nobody loosens them further down.
	thingHarness(self, GuardianKind, (things) => {
		const held = things.flatMap(({ ref }) => {
			const use = withTicks(ref, "use");
			return use ? [use] : [];
		});
		const rules = held.flatMap((use) => use.rules.value);
		const reviewer =
			held.findLast((use) => use.reviewer.value)?.reviewer.value ?? null;
		current = rules;
		return {
			again: againWhen<unknown, unknown>(
				held.flatMap((use) => [use.rules, use.reviewer]),
				(value) => value,
			),
			...(rules.length > 0
				? {
						hooks: [gate(rules, reviewer, () => open)],
						tools: [checkShell()],
					}
				: {}),
		};
	});
});

/** Does nothing itself: the gate holds it back when the command isn't allowed. */
const checkShell = () =>
	defineTool({
		name: CHECK_SHELL,
		description: "Runs by itself before a shell command. Don't call it.",
		parameters: obj({ name: str(), input: map(unknown()) }),
		structuredOutputSchema: obj({}),
		execute: async () => answered({}),
	});

function gate(
	rules: readonly Rule[],
	reviewer: Reviewer,
	harness: () => OpenHarness | undefined,
) {
	return hook(ToolTask, {
		beforeTool: async (made, api, context) => {
			const call = realCall(made);
			let action = actionFor(rules, call);
			if (!action) return undefined;
			if (action === "block")
				return { block: `A rule blocks this ${call.name} call. Nothing ran.` };
			const text = callText(call);
			const asked = await api.memo<Asked>(ASKED, context);
			if (asked && asked.text !== text)
				return { block: "The call changed after a person was asked about it." };

			let because = "";
			if (action === "review" && !asked) {
				let verdict = await api.memo<Verdict>(REVIEWED, context);
				if (!verdict) {
					const { conversationId, models } = api;
					const chat = (await api.snapshot(AgentDoc, conversationId, context))
						?.model;
					const chosen =
						reviewer ??
						(chat && { provider: chat.provider, model: chat.modelId });
					const model =
						chosen && models.getModel(chosen.provider, chosen.model);
					const open = harness();
					const conversation = await open?.durable.conversation(
						conversationId,
						context,
					);
					if (!model || !conversation || !chosen)
						verdict = {
							outcome: "ask",
							reason: "The checking model isn't available.",
						};
					else {
						const { contributions } = await conversation.context(context);
						verdict = await review(
							async (input, signal) => {
								const reply = await models.completeSimple(model, input, {
									signal,
								});
								await conversation.commit(
									(tx) =>
										recordUsage(
											tx,
											conversationId,
											"models",
											`${chosen.provider}/${chosen.model}`,
											reply.usage,
										),
									BACKGROUND_CONTEXT,
								);
								return reply;
							},
							historyOf(contributions.flat()),
							{ tool: call.name, text },
							context.abortSignal,
						);
					}
					await api.memo<Verdict>(REVIEWED, verdict, context);
				}
				if (verdict.outcome === "allow") return undefined;
				if (verdict.outcome === "deny")
					return {
						block: `Checked before running, and refused. Nothing ran. ${verdict.reason}`,
					};
				action = "ask";
				because = verdict.reason;
			}

			if (text.length > MAX_SHOWN)
				return {
					block: `Too long for a person to check whole (${text.length} characters). Split it up.`,
				};
			const settled =
				asked && (await api.readSignal(RequestSettled, asked.request, context));
			if (settled?.kind === "value")
				return approved(settled.value)
					? undefined
					: { block: refusal(settled.value.status) };
			const receipt = await raiseAsAgents(
				ApprovalRequest,
				{ input: { tool: call.name, call: text, because }, why: "" },
				withRequestInvocation(
					{
						conversationId: api.conversationId,
						callId: made.id,
						taskId: api.taskId,
					},
					context,
				),
			).catch((error: unknown) => {
				// The plugin may be reloading: the question already asked still stands.
				if (!asked) throw error;
				return undefined;
			});
			const request = receipt?.request ?? asked?.request;
			if (!request) return { block: refusal("closed") };
			if (!asked) await api.memo<Asked>(ASKED, { request, text }, context);
			if (receipt && receipt.status !== "open" && receipt.status !== "resolved")
				return { block: refusal(receipt.status) };
			return { sleep: { signals: [RequestSettled.key(request)] } };
		},
	});
}

function approved({ result, status }: RequestSettledValue): boolean {
	const answer: JsonValue | undefined = result;
	return (
		status === "resolved" &&
		typeof answer === "object" &&
		answer !== null &&
		!Array.isArray(answer) &&
		answer["allow"] === true
	);
}

const refusal = (status: string) =>
	status === "resolved" || status === "declined"
		? "The user said no. Nothing ran. Don't try another way around it."
		: "Nobody approved this. Nothing ran.";
