import {
	agentTool,
	arr,
	BACKGROUND_CONTEXT,
	bool,
	contribute,
	defineFacet,
	int,
	type JsonValue,
	map,
	obj,
	type RequestId,
	str,
	ThingPlace,
	unknown,
	withTicks,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	AgentDoc,
	chord,
	defineDoc,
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
	type GuardianId,
	GuardianKind,
	MAX_SHOWN,
	Reviewer,
	type Rule,
	RuleAction,
} from "./contract.ts";
import {
	approvalSummaryFor,
	CHECK_SHELL,
	evaluateCall,
	realCall,
	type RuleLayer,
} from "./matching.ts";
import { guardianPlugin } from "./plugin.ts";
import { checkRefused, tooLong, USER_REFUSED } from "./shared/refusals.ts";
import { historyOf, review, type Verdict } from "./shared/review.ts";
import {
	type ActionClassifier,
	GuardianActionClassifiers,
} from "./shared/roam-guardian-policy/policy.ts";
import { callText } from "./shared/rules.ts";
import { PccShellChecks } from "./shared/roam-pcc/shell-check.ts";

/** What a call was asked about: a yes counts for exactly this. */
type Asked = {
	readonly request: RequestId;
	readonly text: string;
	readonly askAction?: "ask" | "review";
	readonly allowanceKey?: string;
};
const ASKED = guardianPlugin.id("asked");
const REVIEWED = guardianPlugin.id("reviewed");
const MAX_SESSION_ALLOWANCES = 500;

/** Session-scoped `Allow for session` keys, persisted across worker idle restarts. */
const SessionAllowances = defineDoc<{ keys: string[] }>({
	kind: guardianPlugin.id("session-allowances"),
	version: 1,
	scope: "session",
	initial: () => ({ keys: [] }),
	checkpointWhen: (_state, _ops, { deltasSinceBase }) => deltasSinceBase >= 32,
});

function createAllowanceStore(harness: () => OpenHarness | undefined) {
	const allowed = new Set<string>();
	let hydratedFrom: OpenHarness | undefined;
	let hydrating: Promise<void> | undefined;

	const ensureHydrated = async () => {
		const open = harness();
		if (!open || open.closing || hydratedFrom === open) return;
		if (!hydrating) {
			hydrating = open.durable
				.commit(
					async (tx) => [...(await tx.doc(SessionAllowances)).keys],
					BACKGROUND_CONTEXT,
				)
				.then((keys) => {
					allowed.clear();
					for (const key of keys) allowed.add(key);
					hydratedFrom = open;
				})
				.catch(() => {
					// Fail closed: keep empty set if durable doc can't be read.
				})
				.finally(() => {
					hydrating = undefined;
				});
		}
		await hydrating;
	};

	const remember = async (key: string) => {
		if (!key) return;
		await ensureHydrated();
		if (allowed.has(key)) return;
		allowed.add(key);
		const open = harness();
		if (!open || open.closing) return;
		await open.durable
			.commit(async (tx) => {
				const doc = await tx.doc(SessionAllowances);
				if (!doc.keys.includes(key)) {
					doc.keys.push(key);
					if (doc.keys.length > MAX_SESSION_ALLOWANCES) {
						doc.keys.splice(0, doc.keys.length - MAX_SESSION_ALLOWANCES);
					}
				}
			}, BACKGROUND_CONTEXT)
			.catch(() => {});
	};

	return {
		ensureHydrated,
		has: (key: string) => allowed.has(key),
		hydrated: () => {
			const open = harness();
			return Boolean(open && hydratedFrom === open);
		},
		remember,
	};
}

export default defineFacet((host, self) => {
	let open: OpenHarness | undefined;
	let currentLayers: readonly RuleLayer[] = [];
	let classifiers: readonly ActionClassifier[] = [];
	const allowances = createAllowanceStore(() => open);

	host.serve(GuardianActionClassifiers, {
		compose: (table) => table.flatMap(({ value }) => (value ? [value] : [])),
	});
	contribute(host, guardianPlugin.id("classifiers"), (part) => {
		const registered = part.registry(GuardianActionClassifiers);
		const sync = () => {
			classifiers = registered.value ?? [];
		};
		part.on(registered, sync);
		sync();
	});
	contribute(host, guardianPlugin.id("harness"), (part) => {
		part.on(part.registry(SessionHarness), (snap) => {
			open = snap.kind === "value" ? snap.value : undefined;
		});
	});
	contribute(host, guardianPlugin.id("pcc-shell"), (part) => {
		part.contribute(PccShellChecks, {
			tool: CHECK_SHELL,
			applies: (name, input) => {
				const evaluated = evaluateCall(
					currentLayers,
					classifiers,
					{ name, arguments: input },
					allowances.hydrated() ? allowances.has : undefined,
				);
				return (
					evaluated.block !== undefined ||
					evaluated.asks.length > 0 ||
					evaluated.reviews.length > 0
				);
			},
		});
	});
	// Rules set further up apply too, so nobody loosens them further down.
	thingHarness(self, GuardianKind, (things) => {
		const held = things.flatMap(({ ref, thing }) => {
			const use = withTicks(ref, "use");
			return use ? [{ thing: thing as GuardianId, use }] : [];
		});
		if (held.length === 0) {
			currentLayers = [];
			return {};
		}
		const layers: RuleLayer[] = held.map(({ thing, use }) => ({
			thing,
			rules: use.rules.value,
			reviewer: use.reviewer.value,
		}));
		const rules = layers.flatMap((layer) => layer.rules);
		const reviewer =
			layers.findLast((layer) => layer.reviewer)?.reviewer ?? null;
		currentLayers = layers;
		const status = statusTool(rules, reviewer);
		const hasRestrictive = rules.some((rule) => rule.action !== "allow");
		return {
			description: "Tool-call approval rules and status",
			again: againWhen<unknown, unknown>(
				held.flatMap(({ use }) => [use.rules, use.reviewer]),
				(value) => value,
			),
			tools: hasRestrictive ? [status, checkShell()] : [status],
			...(hasRestrictive
				? {
						hooks: [
							gate(
								layers,
								reviewer,
								() => classifiers,
								() => open,
								allowances,
							),
						],
					}
				: {}),
		};
	});
});

const statusTool = (rules: readonly Rule[], reviewer: Reviewer) =>
	defineTool({
		name: agentTool(GuardianKind.name, "status"),
		description:
			"Inspect the effective stacked Guardian tool-call rules and checking model in this session (read-only).",
		parameters: obj({}),
		structuredOutputSchema: obj({
			active: bool(),
			ruleCount: int(),
			rules: arr(
				obj({
					tool: str(),
					pattern: str(),
					action: RuleAction,
				}),
			),
			reviewer: Reviewer,
		}),
		replay: "safe",
		execute: async () =>
			answered({
				active: rules.some((rule) => rule.action !== "allow"),
				ruleCount: rules.length,
				rules: rules.map(({ tool, pattern, action }) => ({
					tool,
					pattern,
					action,
				})),
				reviewer,
			}),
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
	layers: readonly RuleLayer[],
	reviewer: Reviewer,
	getClassifiers: () => readonly ActionClassifier[],
	harness: () => OpenHarness | undefined,
	allowances: ReturnType<typeof createAllowanceStore>,
) {
	return hook(ToolTask, {
		beforeTool: async (made, api, context) => {
			await allowances.ensureHydrated();
			const call = realCall(made);
			const { block, asks, reviews, semantics } = evaluateCall(
				layers,
				getClassifiers(),
				call,
				allowances.has,
				String(api.conversationId),
			);
			if (block)
				return { block: `A rule blocks this ${call.name} call. Nothing ran.` };
			if (asks.length === 0 && reviews.length === 0) return undefined;
			const matchedAction: "ask" | "review" =
				asks.length > 0 ? "ask" : "review";
			const activeMatches = matchedAction === "ask" ? asks : reviews;
			const singleMatch =
				activeMatches.length === 1 ? activeMatches[0] : undefined;
			let action: "ask" | "review" = matchedAction;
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
						singleMatch?.layer.reviewer ??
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
					return { block: checkRefused(verdict.reason) };
				action = "ask";
				because = verdict.reason;
			}

			if (text.length > MAX_SHOWN) return { block: tooLong(text.length) };
			const settled =
				asked && (await api.readSignal(RequestSettled, asked.request, context));
			if (asked && settled?.kind === "value") {
				const decision = approvalDecision(settled.value);
				if (!decision.allow) return { block: refusal(settled.value.status) };
				// Session allowances apply strictly to a single `ask` rule, never multi-rule batches, `review`, or `block`.
				if (
					decision.scope === "session" &&
					asked.askAction === "ask" &&
					asked.allowanceKey
				) {
					await allowances.remember(asked.allowanceKey);
				}
				return undefined;
			}

			// Resolve the true home workspace only when a single rule matched (never ambiguous across multi-rule batches).
			let homeWorkspace: WorkspaceId | undefined;
			if (singleMatch) {
				try {
					homeWorkspace = await chord(
						async (ctx) =>
							(await ctx.get(ThingPlace, { thing: singleMatch.layer.thing }))
								.workspace.value,
						context,
					);
				} catch {
					homeWorkspace = undefined;
				}
			}

			const summary = approvalSummaryFor(activeMatches, semantics);
			const semanticTarget =
				singleMatch?.matchedSubject === "semantic"
					? singleMatch.semantic
					: undefined;
			const actionName = semanticTarget
				? semanticTarget.action.slice(0, 120)
				: "";
			const target = semanticTarget ? semanticTarget.target.slice(0, 500) : "";
			const ruleInfo =
				singleMatch && homeWorkspace !== undefined
					? {
							thing: singleMatch.layer.thing,
							workspace: homeWorkspace,
							ruleId: singleMatch.rule.id,
							tool: singleMatch.rule.tool,
							pattern: singleMatch.rule.pattern,
							action: matchedAction,
							matchedSubject: singleMatch.matchedSubject,
						}
					: null;

			const receipt = await raiseAsAgents(
				ApprovalRequest,
				{
					input: {
						tool: call.name,
						call: text,
						because,
						summary,
						actionName,
						target,
						rule: ruleInfo,
					},
					why: summary,
				},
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
			if (!asked) {
				await api.memo<Asked>(
					ASKED,
					{
						request,
						text,
						askAction: matchedAction,
						...(matchedAction === "ask" && singleMatch
							? { allowanceKey: singleMatch.allowanceKey }
							: {}),
					},
					context,
				);
			}
			if (receipt && receipt.status !== "open" && receipt.status !== "resolved")
				return { block: refusal(receipt.status) };
			return { sleep: { signals: [RequestSettled.key(request)] } };
		},
	});
}

function approvalDecision({ result, status }: RequestSettledValue): {
	readonly allow: boolean;
	readonly scope: "once" | "session";
} {
	const answer: JsonValue | undefined = result;
	if (
		status !== "resolved" ||
		typeof answer !== "object" ||
		answer === null ||
		Array.isArray(answer) ||
		answer["allow"] !== true
	) {
		return { allow: false, scope: "once" };
	}
	return {
		allow: true,
		scope: answer["scope"] === "session" ? "session" : "once",
	};
}

const refusal = (status: string) =>
	status === "resolved" || status === "declined"
		? USER_REFUSED
		: "Nobody approved this. Nothing ran.";
