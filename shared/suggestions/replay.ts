// Asks the conversation's own model with the request it just answered, so the
// provider's prompt cache pays for nearly all of it.
import { draftInstructions } from "./instructions.ts";

const MAX_UNCACHED_TOKENS = 16_000;

interface Tokens {
	readonly input: number;
	readonly cacheRead: number;
	readonly cacheWrite: number;
}

/** Whether a repeat of the request `answer` replied to costs little: it is small, or its provider caches. */
export function cheapToRepeat({ cacheRead, cacheWrite, input }: Tokens) {
	return cacheRead + cacheWrite > 0 || input <= MAX_UNCACHED_TOKENS;
}

/** Whether a repeat was mostly read anew: something changes this conversation's requests on their way. */
export function missedCache({ cacheRead, cacheWrite, input }: Tokens) {
	const read = input + cacheWrite;
	return read > MAX_UNCACHED_TOKENS && read > cacheRead;
}

/** The last request, its answer, and a request for the draft. */
export function continued<M>(
	messages: readonly M[],
	answer: M,
	instructions: string,
) {
	return [
		...messages,
		answer,
		{
			role: "user" as const,
			content: `<next_message>\nAutomatic note, not from the user. Don't continue the work or call tools.\n${draftInstructions(instructions)}\n</next_message>`,
			timestamp: Date.now(),
		},
	];
}

interface CodexModel {
	readonly api: string;
	readonly compat?: object | undefined;
}

/**
 * The reasoning level to repeat with. Another one than the chat's misses the
 * cache, except where our Codex providers send it as an update.
 */
export function repeatLevel<L extends string>(model: CodexModel, used: L) {
	return used !== "off" &&
		used !== "minimal" &&
		model.api === "openai-codex-responses" &&
		model.compat &&
		"supportsMidConvoEffort" in model.compat &&
		model.compat.supportsMidConvoEffort === true
		? ("low" as const)
		: used;
}
