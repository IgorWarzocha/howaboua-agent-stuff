import type { Prompt } from "./prompts.ts";

export type Answer = { selections: string[]; other?: string; comment?: string };

function answerProblem(
	prompt: Prompt,
	{ selections, other, comment }: Answer,
	allowOther: boolean,
): string | undefined {
	const count = selections.length + Number(other !== undefined);
	if (!count && !comment?.trim()) return "supply a selection, other or comment";
	if (!prompt.multiple && count > 1)
		return "choose only one selection or other";
	if (new Set(selections).size !== selections.length)
		return "do not repeat choice labels";
	if (
		!selections.every((label) =>
			prompt.choices.some((choice) => choice.label === label),
		)
	)
		return "selections must match choice labels";
	if (
		other !== undefined &&
		!allowOther &&
		(prompt.choices.length || !other.trim())
	)
		return "Other is unavailable";
	return undefined;
}

export function answerBatchProblem(
	prompts: Prompt[],
	answers: Answer[],
	allowOther: boolean,
) {
	if (answers.length !== prompts.length)
		return `Provide exactly ${prompts.length} answers in prompt order.`;
	for (const [i, prompt] of prompts.entries()) {
		const problem = answerProblem(prompt, answers[i]!, allowOther);
		if (problem) return `Answer ${i + 1}: ${problem}.`;
	}
	return undefined;
}

// An absent Other is unselected. An explicitly blank Other requests a rephrase.
export function answerSelections(
	{ selections, other }: Answer,
	source: "User" | "Main agent",
) {
	if (other === undefined) return selections;
	const text =
		other.trim() || source + " asked for rephrase, split, or follow-up.";
	return selections.includes(text) ? selections : [...selections, text];
}

export function responsesForAgent(
	answers: Answer[],
	source: "User" | "Main agent",
) {
	return answers.map((answer, index) => ({
		id: "p" + (index + 1),
		selections: answerSelections(answer, source),
		...(answer.comment?.trim() ? { comment: answer.comment.trim() } : {}),
	}));
}
