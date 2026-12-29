import {
	arr,
	bool,
	invalid,
	obj,
	oneOf,
	opt,
	participant,
	str,
	type Static,
} from "@earendil-works/pi-roam/v1";
import { preparePrompts } from "../shared/prompts.ts";
import { answerBatchProblem } from "../shared/answers.ts";
import { askPlugin } from "../plugin.ts";

const choice = obj({ label: str({ min: 1 }), description: opt(str()) });
const prompt = obj({
	title: str({ min: 1 }),
	body: opt(str()),
	multiple: opt(bool()),
	choices: opt(arr(choice)),
});
const response = obj({
	selections: arr(str()),
	other: opt(str()),
	comment: opt(str()),
});
export const askParameters = obj({
	prompts: opt(arr(prompt, { min: 1 })),
	delivery: opt(oneOf("wait", "steer")),
	handoff: opt(bool()),
	pending: opt(bool()),
	reply: opt(obj({ id: str({ min: 1 }), responses: arr(response) })),
});

const requestInput = obj({
	handoff: bool(),
	allowOther: bool(),
	prompts: arr(
		obj({
			title: str({ min: 1 }),
			body: opt(str()),
			multiple: bool(),
			choices: arr(choice),
		}),
		{ min: 1 },
	),
});
export type AskInput = Static<typeof requestInput>;
export type Prompt = AskInput["prompts"][number];

export function prepare(args: Static<typeof askParameters>): AskInput {
	const prepared = preparePrompts(args);
	if ("error" in prepared) throw invalid("args", prepared.error);
	return {
		handoff: prepared.handoff,
		allowOther: true,
		prompts: prepared.prompts,
	};
}

export type Response = Static<typeof response>;
export const askAnswer = obj({ responses: arr(response) });
export type Answer = Static<typeof askAnswer>;

export function validateAnswer(
	{ prompts, allowOther }: AskInput,
	{ responses }: Answer,
) {
	const problem = answerBatchProblem(prompts, responses, allowOther);
	if (problem) throw invalid("args", problem);
}

export const AskRequest = askPlugin.request("questions", {
	version: 1,
	input: requestInput,
	answer: askAnswer,
	workerRaise: true,
	raisedBy: "agents",
	notice: false,
	answeredBy: { atLeast: participant },
	title: "Ask",
	describe: ({ prompts, handoff }) =>
		(handoff ? "Human action needed: " : "") +
		prompts[0]!.title +
		(prompts.length > 1 ? " (+" + (prompts.length - 1) + ")" : ""),
	validateAnswer,
});
