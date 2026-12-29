// What the suggestion model is asked, and how.
import { uuidv7 } from "@earendil-works/pi-roam/v1";
import { predictionFork } from "./shared/prediction-fork.ts";
import type {
	Api,
	AssistantMessage,
	Message,
	Model,
	SimpleStreamOptions,
} from "@earendil-works/pi-roam/v1/worker";
import { draftInstructions } from "./shared/instructions.ts";
import { continued, repeatLevel } from "./shared/replay.ts";
import { clipTurn, recentTurns, textOf } from "./shared/turns.ts";

/** A conversation's last request, as it was sent, and its answer. */
export interface LastRequest {
	readonly messages: readonly Message[];
	readonly answer: AssistantMessage;
	readonly sourceTurnId?: string;
}

interface DraftRequest {
	readonly messages: Message[];
	readonly options: SimpleStreamOptions;
}

export function repeatRequest(
	{ answer, messages, sourceTurnId }: LastRequest,
	instructions: string,
	model: Model<Api>,
	sessionId: string | undefined,
): DraftRequest {
	const reasoning = repeatLevel(model, answer.thinkingLevel ?? "off");
	const fork =
		sessionId && model.api === "openai-codex-responses"
			? predictionFork(sessionId, uuidv7, sourceTurnId)
			: undefined;
	return {
		messages: continued<Message>(messages, answer, instructions),
		options: {
			// The conversation's own connection and chain stay as they are.
			disableContinuation: true,
			transport: fork ? "websocket" : "sse",
			...(fork ?? (sessionId ? { sessionId } : {})),
			...(reasoning === "off" ? {} : { reasoning }),
		},
	};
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
