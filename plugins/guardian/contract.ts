import {
	arr,
	bool,
	editor,
	type IdOf,
	invalid,
	method,
	nul,
	nullable,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	viewer,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { guardianPlugin } from "./plugin.ts";
import { PluginSettings } from "./shared/roam-settings-group/group.ts";

const RuleActionV1 = oneOf("block", "ask", "review");
const RuleV1 = obj({
	id: str({ min: 1, max: 100 }),
	tool: str({ max: 300 }),
	pattern: str({ max: 4096 }),
	action: RuleActionV1,
});
export type RuleV1 = Static<typeof RuleV1>;
const RulesV1 = arr(RuleV1, { max: 200 });

export const RuleAction = oneOf("block", "ask", "review", "allow");

export const Rule = obj({
	id: str({ min: 1, max: 100 }),
	/** `""` for shell commands, whichever tool runs them. */
	tool: str({ max: 300 }),
	/** A regular expression, `""` for every call. */
	pattern: str({ max: 4096 }),
	action: RuleAction,
});
export type Rule = Static<typeof Rule>;

const RuleDraft = obj({
	id: opt(str({ max: 100 })),
	tool: str({ max: 300 }),
	pattern: str({ max: 4096 }),
	action: RuleAction,
});

export const Rules = arr(Rule, { max: 200 });
/** The model that checks calls, null for the conversation's own. */
export const Reviewer = nullable(
	obj({ provider: str<ProviderId>(), model: str<ModelId>() }),
);
export type Reviewer = Static<typeof Reviewer>;

export function checkPattern(pattern: string): void {
	try {
		new RegExp(pattern);
	} catch {
		throw invalid("args", "guardian: not a regular expression", {
			message: messages.message("badPattern"),
		});
	}
}

const GuardianKindV1 = guardianPlugin.thing("rules", {
	implements: PluginSettings,
	version: 1,
	make: { atLeast: editor, for: "people" },
	state: { rules: RulesV1, reviewer: Reviewer },
	methods: {
		setRules: method(obj({ rules: RulesV1 }), nul()),
		setReviewer: method(obj({ reviewer: Reviewer }), nul()),
	},
	ticks: {
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: ["rules", "reviewer"],
			atLeast: viewer,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: ["rules", "reviewer", "setRules", "setReviewer"],
			atLeast: editor,
		},
	},
	input: obj({}),
	seed: { name: "Guardian", input: {} },
});

export const GuardianKind = GuardianKindV1.evolve(
	(e) => e.state("rules", Rules).args("setRules", obj({ rules: Rules })),
	{
		input: obj({
			rules: opt(arr(RuleDraft, { max: 200 })),
			reviewer: opt(Reviewer),
		}),
	},
);
export type GuardianId = IdOf<typeof GuardianKind>;

/** The longest call a person can judge whole. */
export const MAX_SHOWN = 20_000;

const MatchedRule = obj({
	thing: str<GuardianId>(),
	workspace: WorkspaceId,
	ruleId: str({ max: 100 }),
	tool: str({ max: 300 }),
	pattern: str({ max: 4096 }),
	action: oneOf("ask", "review"),
	matchedSubject: oneOf("raw", "semantic"),
});

export const ApprovalRequest = guardianPlugin.request("approval", {
	version: 2,
	input: obj({
		tool: str({ max: 300 }),
		call: str({ max: MAX_SHOWN }),
		/** What the checking model said, `""` when a rule asks. */
		because: str({ max: 1000 }),
		/** Human-readable semantic summary from a GuardianPolicy classifier, or `""`. */
		summary: str({ max: 500 }),
		/** Semantic action name (e.g. `browser.user`), or `""` for raw tool/shell calls. */
		actionName: str({ max: 120 }),
		/** Target matched by semantic rules (e.g. hostname), or `""`. */
		target: str({ max: 500 }),
		/** Owning rule metadata with its true home workspace; `null` when unavailable. */
		rule: nullable(MatchedRule),
	}),
	answer: obj({
		allow: bool(),
		scope: oneOf("once", "session"),
	}),
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("approvalTitle"),
	describe: ({ summary, tool }) => summary || `Run ${tool}?`,
	waiting: "Waiting for a person's approval",
	migrate: {
		input(old, from) {
			if (from !== 1 || !old || typeof old !== "object" || Array.isArray(old))
				throw new Error("Invalid Guardian approval input migration");
			const record = old as Record<string, unknown>;
			return {
				tool: typeof record["tool"] === "string" ? record["tool"] : "",
				call: typeof record["call"] === "string" ? record["call"] : "",
				because: typeof record["because"] === "string" ? record["because"] : "",
				summary: "",
				actionName: "",
				target: "",
				rule: null,
			};
		},
		answer(old, from) {
			if (from !== 1 || !old || typeof old !== "object" || Array.isArray(old))
				throw new Error("Invalid Guardian approval answer migration");
			const record = old as Record<string, unknown>;
			return {
				allow: record["allow"] === true,
				scope: "once" as const,
			};
		},
	},
});
