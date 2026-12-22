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
import { HANDOFF_CHOICES, OTHER_OPTION_LABEL } from "./contract.ts";
import { askPlugin } from "./plugin.ts";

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
	if (!args.prompts?.length)
		throw invalid("args", "Provide at least one prompt.");
	const handoff = args.handoff === true;
	if (handoff && args.delivery === "steer")
		throw invalid("args", "Handoffs require wait delivery.");
	const prompts = args.prompts.map(
		({ title, body, choices = [], multiple = false }) => {
			if (!title.trim()) throw invalid("args", "Every prompt needs a title.");
			const labels = new Set<string>();
			const options = choices.map(({ label, description }) => {
				label = label.trim();
				if (!label || labels.has(label) || label === OTHER_OPTION_LABEL)
					throw invalid(
						"args",
						"Use distinct choice labels. Other/rephrase is automatic.",
					);
				labels.add(label);
				return {
					label,
					...(description?.trim() ? { description: description.trim() } : {}),
				};
			});
			const defaults = handoff && !options.length;
			return {
				title: title.trim(),
				...(body?.trim() ? { body: body.trim() } : {}),
				multiple: !defaults && multiple,
				choices: defaults
					? HANDOFF_CHOICES.map((label) => ({ label }))
					: options,
			};
		},
	);
	return { handoff, allowOther: true, prompts };
}

export type Response = Static<typeof response>;
export const askAnswer = obj({ responses: arr(response) });
export type Answer = Static<typeof askAnswer>;

// An absent Other is unselected. An explicitly blank Other asks for a rephrase.
export function validResponse(
	prompt: Prompt,
	allowOther: boolean,
	{ selections, other, comment }: Response,
) {
	const count = selections.length + Number(other !== undefined);
	return (
		(count > 0 || !!comment?.trim()) &&
		(prompt.multiple || count <= 1) &&
		new Set(selections).size === selections.length &&
		selections.every((label) =>
			prompt.choices.some((choice) => choice.label === label),
		) &&
		(other === undefined ||
			allowOther ||
			(!prompt.choices.length && !!other.trim()))
	);
}

export function validateAnswer(
	{ prompts, allowOther }: AskInput,
	{ responses }: Answer,
) {
	if (
		responses.length !== prompts.length ||
		!prompts.every((p, i) => validResponse(p, allowOther, responses[i]!))
	)
		throw invalid("args", "Answer each prompt with a valid selection.");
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
