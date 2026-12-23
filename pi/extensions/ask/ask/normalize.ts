import { arr, compile, obj, opt, str, union } from "@earendil-works/pi-schema";
import type { Answer } from "../src/shared/answers.js";
import { AnswerFields, type AskPrompt, type AskResponse } from "./contracts.js";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

export function textContent(text: string): { type: "text"; text: string } {
	return { type: "text", text };
}

const ASK_FIELDS = ["handoff", "prompts", "delivery"];
const PROMPT_FIELDS = ["title", "body", "multiple", "choices"];
const CHOICE_FIELDS = ["label", "description"];
const CHOICE_SHAPE = "{ label, description? }";

function unknownField(
	value: Record<string, unknown>,
	fields: string[],
	path: string,
): string | undefined {
	const field = Object.keys(value).find((key) => !fields.includes(key));
	return field === undefined
		? undefined
		: `Unknown field ${path}${field}. Valid: ${fields.join(", ")}. Call ask({}) for usage.`;
}

/** Why a tool call would lose input to normalization, so a misnamed field fails instead of vanishing. */
export function askInputProblem(params: unknown): string | undefined {
	if (!isRecord(params)) return undefined;
	const top = unknownField(params, ASK_FIELDS, "");
	if (top) return top;
	if (!Array.isArray(params["prompts"])) return undefined;
	for (const [index, prompt] of params["prompts"].entries()) {
		if (!isRecord(prompt)) continue;
		const path = `prompts[${index}]`;
		const field = unknownField(prompt, PROMPT_FIELDS, `${path}.`);
		if (field) return `${field} Choices: [${CHOICE_SHAPE}]`;
		if (!Array.isArray(prompt["choices"])) continue;
		for (const [choiceIndex, choice] of prompt["choices"].entries()) {
			const choicePath = `${path}.choices[${choiceIndex}]`;
			if (!isRecord(choice)) return `${choicePath} must be ${CHOICE_SHAPE}`;
			const choiceField = unknownField(choice, CHOICE_FIELDS, `${choicePath}.`);
			if (choiceField) return choiceField;
		}
	}
	return undefined;
}

export function isSteeringAskInput(input: unknown): boolean {
	return (
		isRecord(input) &&
		input["delivery"] === "steer" &&
		input["handoff"] !== true
	);
}

export function isAskDiscoveryInput(input: unknown): boolean {
	return (
		input === undefined ||
		(isRecord(input) &&
			!Array.isArray(input) &&
			Object.keys(input).length === 0)
	);
}

const composerAnswers = compile(
	arr(union([arr(str()), obj({ id: opt(str()), ...AnswerFields })])),
);

// The public composer callback also accepts arrays of text instead of objects.
export function readComposerAnswers(
	prompts: AskPrompt[],
	value: unknown,
): Answer[] | null {
	if (value === null || value === undefined) return null;
	if (!composerAnswers.check(value))
		throw new Error("Invalid Ask composer answers.");
	return value.map((item, index) => {
		const prompt = prompts[index];
		const answer = Array.isArray(item) ? { selections: item } : item;
		if (answer.id !== undefined && answer.id !== prompt?.id)
			throw new Error("Provide answers in prompt order.");
		const { selections = [], other, comment } = answer;
		if (
			prompt &&
			!prompt.choices.length &&
			selections.length === 1 &&
			other === undefined
		)
			return {
				selections: [],
				other: selections[0]!,
				...(comment !== undefined && { comment }),
			};
		return {
			selections,
			...(other !== undefined && { other }),
			...(comment !== undefined && { comment }),
		};
	});
}

export function summarizeResponses(
	prompts: AskPrompt[],
	responses: AskResponse[],
): string {
	return responses
		.map((response, index) => {
			const prompt = prompts[index];
			const selection = `${prompt?.title ?? `Prompt ${index + 1}`}: ${response.selections.join(", ") || "No selection"}`;
			return response.comment
				? `${selection}\n  Comment: ${response.comment}`
				: selection;
		})
		.join("\n");
}
