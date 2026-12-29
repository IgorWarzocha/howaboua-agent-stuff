// What starts a turn of a bot that nobody typed. Roam draws an input with an author as a message in a box. These carry
// their author for the agent only, so people see one line.
import { inputAuthor, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import {
	type Conversation,
	ConversationBusy,
} from "@earendil-works/pi-roam/v1/worker";
import type { Context, JsonValue, Static } from "@earendil-works/pi-roam/v1";
import { writeOnce } from "../chat/post.ts";
import { type ChatNews, FromChat, type Turn } from "../contract.ts";
import { botsPlugin } from "../plugin.ts";

const LOOK_BACK = 100;

export const turnDraft = ({
	from,
	text,
	entry,
	request,
}: Static<typeof Turn>) => ({
	type: "input" as const,
	content: inputDraft(
		{ kind: "plugin", plugin: botsPlugin.name, name: from },
		text,
		[],
	).content,
	// It came as JSON from our own server.
	entry: { kind: entry.kind, data: entry.data as JsonValue },
	requestId: request,
});

/** The same without a turn: it is there when the next one comes. */
export function tell(
	conversation: Conversation,
	turn: Static<typeof Turn>,
	context: Context,
) {
	const { content, entry, requestId } = turnDraft(turn);
	const model = [{ role: "user" as const, content, timestamp: Date.now() }];
	return writeOnce(conversation, requestId, { ...entry, model }, context);
}

/** The chat's agent wrote the bot itself just before it summed up there. Both say the same. */
async function isKnown(
	conversation: Conversation,
	{ by, lines, chat }: ChatNews,
	context: Context,
) {
	const since = lines.at(-1)?.since;
	// What people said there was for its agent. Another bot's words are news.
	if (by !== undefined || since === undefined || lines.some(({ bot }) => bot))
		return false;
	const { items } = await conversation.entries(
		{ order: "descending" },
		LOOK_BACK,
		undefined,
		context,
	);
	return items.some((entry) => {
		const author = inputAuthor(entry);
		const message = entry.model?.[0];
		return (
			author?.kind === "agent" &&
			author.session === chat &&
			!!message &&
			message.timestamp >= since
		);
	});
}

/** Never into the queue: Roam would show it there as somebody's message, with everything only the agent reads. */
export async function startTurn(
	conversation: Conversation,
	turn: Static<typeof Turn>,
	context: Context,
) {
	if (turn.entry.kind === FromChat.kind) {
		// It came as JSON from our own server.
		const news = turn.entry.data as ChatNews;
		if (await isKnown(conversation, news, context)) {
			const entry = { ...turn.entry, data: { ...news, aside: true } };
			await tell(conversation, { ...turn, entry }, context);
			return "known";
		}
	}
	try {
		await conversation.submit(
			{ ...turnDraft(turn), whenBusy: "reject" },
			context,
		);
		return "started";
	} catch (error) {
		if (error instanceof ConversationBusy) return "busy";
		throw error;
	}
}
