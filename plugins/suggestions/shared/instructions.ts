const DRAFT_REQUEST =
	"Return only one concise draft of the user's next request to the assistant.";

export const DEFAULT_INSTRUCTIONS = `Advance the user's goal with a productive next step.
Do not echo the conversation or repeat requests, suggestions or completed work.
Avoid routine requests for commit hashes, summaries or more verification unless they unblock progress.
Use placeholders for missing details.`;

export function draftInstructions(instructions: string) {
	return [DRAFT_REQUEST, instructions.trim()].filter(Boolean).join("\n\n");
}
