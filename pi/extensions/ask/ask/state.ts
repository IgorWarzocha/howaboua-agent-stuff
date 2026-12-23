import type { Answer } from "../src/shared/answers.js";
import type { AskPrompt, PromptChoice, PromptState } from "./contracts.js";

export function createPromptState(): PromptState {
	return { selections: [], customText: "", customEnabled: false, comment: "" };
}

export function promptStateResponded(
	promptState: PromptState | undefined,
): boolean {
	return (
		(promptState?.selections.length ?? 0) > 0 ||
		promptState?.customEnabled === true ||
		Boolean(promptState?.comment.trim())
	);
}

export function promptAnswer(state: PromptState): Answer {
	return {
		selections: state.selections,
		...(state.customEnabled && { other: state.customText }),
		...(state.comment.trim() && { comment: state.comment.trim() }),
	};
}

export function saveComment(
	promptState: PromptState,
	submittedText: unknown,
): void {
	promptState.comment = typeof submittedText === "string" ? submittedText : "";
}

export function saveCustomSelection(
	prompt: Pick<AskPrompt, "multiple"> | undefined,
	promptState: PromptState,
	submittedText: unknown,
): void {
	promptState.customText =
		typeof submittedText === "string" ? submittedText : "";
	promptState.customEnabled = true;
	if (!prompt?.multiple) promptState.selections = [];
}

export function clearCustomSelection(promptState: PromptState): void {
	promptState.customText = "";
	promptState.customEnabled = false;
}

export function pickChoiceSelection(
	prompt: Pick<AskPrompt, "multiple"> | undefined,
	promptState: PromptState,
	choice: PromptChoice | undefined,
): void {
	if (!choice) return;
	if (prompt?.multiple) {
		promptState.selections = promptState.selections.includes(choice.label)
			? promptState.selections.filter((item) => item !== choice.label)
			: [...promptState.selections, choice.label];
		return;
	}

	promptState.selections = [choice.label];
	promptState.customEnabled = false;
}
