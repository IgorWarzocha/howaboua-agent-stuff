// What the suggestion model is asked, and how.
import type {
	Api,
	AssistantMessage,
	Message,
	Model,
	ModelThinkingLevel,
	SimpleStreamOptions,
} from "@earendil-works/pi-roam/v1/worker";
import { draftInstructions } from "./shared/instructions.ts";
import { continued } from "./shared/replay.ts";
import { clipTurn, recentTurns, textOf } from "./shared/turns.ts";

/** A conversation's last request, as it was sent, and its answer. */
export interface LastRequest {
	readonly messages: readonly Message[];
	readonly answer: AssistantMessage;
}

interface DraftRequest {
	readonly messages: Message[];
	readonly options: SimpleStreamOptions;
}

export function repeatRequest(
	{ answer, messages }: LastRequest,
	instructions: string,
	model: Model<Api>,
	sessionId: string | undefined,
): DraftRequest {
	const reasoning = level(model, answer.thinkingLevel);
	return {
		messages: continued<Message>(messages, answer, instructions),
		options: {
			// The conversation's own connection and chain stay as they are.
			disableContinuation: true,
			transport: "sse",
			...(sessionId ? { sessionId } : {}),
			...(reasoning ? { reasoning } : {}),
		},
	};
}

/** Another level than the conversation's misses the cache, except where Codex takes it as an update. */
function level(model: Model<Api>, used: ModelThinkingLevel = "off") {
	if (used === "off") return undefined;
	return used !== "minimal" &&
		model.api === "openai-codex-responses" &&
		model.compat &&
		"supportsMidConvoEffort" in model.compat &&
		model.compat.supportsMidConvoEffort === true
		? "low"
		: used;
}

export function excerptRequest(
	{ answer, messages }: LastRequest,
	instructions: string,
): DraftRequest {
	const turns = [...messages, answer].flatMap((message) => {
		if (message.role !== "user" && message.role !== "assistant") return [];
		const { role } = message;
		const text = textOf(message.content);
		return text.trim() ? [{ role, text: clipTurn({ role, text }) }] : [];
	});
	return {
		messages: [
			{
				role: "user",
				content: `${draftInstructions(instructions)}\n\nConversation:\n${JSON.stringify(recentTurns(turns))}`,
				timestamp: Date.now(),
			},
		],
		options: {},
	};
}
