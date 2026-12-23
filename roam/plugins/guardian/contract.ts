import {
	arr,
	bool,
	editor,
	invalid,
	method,
	nul,
	nullable,
	obj,
	oneOf,
	participant,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import type { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { guardianPlugin } from "./plugin.ts";

export const Rule = obj({
	id: str({ min: 1, max: 100 }),
	/** `""` for shell commands, whichever tool runs them. */
	tool: str({ max: 300 }),
	/** A regular expression, `""` for every call. */
	pattern: str({ max: 4096 }),
	action: oneOf("block", "ask", "review"),
});
export type Rule = Static<typeof Rule>;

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

export const GuardianKind = guardianPlugin.thing("rules", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	state: { rules: Rules, reviewer: Reviewer },
	methods: {
		setRules: method(obj({ rules: Rules }), nul()),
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

/** The longest call a person can judge whole. */
export const MAX_SHOWN = 20_000;

export const ApprovalRequest = guardianPlugin.request("approval", {
	version: 1,
	input: obj({
		tool: str({ max: 300 }),
		call: str({ max: MAX_SHOWN }),
		/** What the checking model said, `""` when a rule asks. */
		because: str({ max: 1000 }),
	}),
	answer: obj({ allow: bool() }),
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("approvalTitle"),
	describe: ({ tool }) => `Run ${tool}?`,
	waiting: "Waiting for a person's approval",
});
