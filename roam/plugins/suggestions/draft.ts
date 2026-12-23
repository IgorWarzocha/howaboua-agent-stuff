// Writes one draft of the user's next message.
import type {
	AssistantMessage,
	Context as ModelContext,
	Message,
} from "@earendil-works/pi-roam/v1/worker";

const REQUEST =
	"Return only one concise draft of the user's next request to the assistant.";
const MAX_TURN_CHARS = 3_000;
const MAX_CHARS = 16_000;
const MAX_TURNS = 10;

/** What the draft is written from; undefined when the assistant didn't have the last word. */
function recentTurns(messages: readonly Message[]) {
	const turns = messages.flatMap(({ content, role }) => {
		if (role !== "user" && role !== "assistant") return [];
		const text =
			typeof content === "string"
				? content
				: content
						.flatMap((part) => (part.type === "text" ? [part.text] : []))
						.join("\n");
		return text.trim() ? [{ role, text }] : [];
	});
	if (turns.at(-1)?.role !== "assistant") return undefined;
	const kept: typeof turns = [];
	let left = MAX_CHARS;
	for (const { role, text } of turns.slice(-MAX_TURNS).toReversed()) {
		const limit = Math.min(MAX_TURN_CHARS, left);
		if (limit <= 0) break;
		// A request says what it wants first, a reply where things stand last.
		const clipped = role === "user" ? text.slice(0, limit) : text.slice(-limit);
		left -= clipped.length;
		kept.push({ role, text: clipped });
	}
	return kept.toReversed();
}

export async function writeDraft(
	messages: readonly Message[],
	instructions: string,
	complete: (context: ModelContext) => Promise<AssistantMessage>,
): Promise<string> {
	const turns = recentTurns(messages);
	if (!turns) return "";
	const { content, stopReason } = await complete({
		systemPrompt: [REQUEST, instructions.trim()].filter(Boolean).join("\n\n"),
		messages: [
			{
				role: "user",
				content: `Conversation:\n${JSON.stringify(turns)}`,
				timestamp: Date.now(),
			},
		],
	});
	if (stopReason !== "stop") return "";
	const text = content.findLast(
		(part) => part.type === "text" && part.text.trim() !== "",
	);
	return text?.type === "text" ? text.text.trim().replace(/\s+/g, " ") : "";
}
