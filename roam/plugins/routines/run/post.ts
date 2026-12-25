// What routines say in the chat. People see every post. The agent gets one short note about the ones it hasn't read,
// so a busy routine doesn't fill its context.
import type { Context } from "@earendil-works/pi-roam/v1";
import {
	conversationId,
	type ConversationKey,
	inputDraft,
} from "@earendil-works/pi-roam/v1/harness";
import {
	AssistantEntry,
	type Conversation,
	type EntryId,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { author } from "../author.ts";
import { type Posted, RoutinePost } from "../plugin.ts";
import { POSTED } from "../tool-copy.ts";

const MAX_NOTED = 5;
const MAX_NOTE = 240;

export async function post(
	open: OpenHarness,
	main: ConversationKey,
	{ name, text, request }: { name: string; text: string; request: string },
	context: Context,
) {
	const conversation = await open.durable.conversation(
		conversationId(main),
		context,
	);
	if (!conversation) throw new Error("The conversation is gone");
	const before = await lastNote(conversation, context);
	const short = text.length > MAX_NOTE ? `${text.slice(0, MAX_NOTE)}…` : text;
	const at = Date.now();
	const all = [...(before?.posts ?? []), { name, at, text: short }];
	const unread = {
		posts: all.slice(-MAX_NOTED),
		earlier: (before?.earlier ?? 0) + Math.max(0, all.length - MAX_NOTED),
	};
	const { content } = inputDraft(author(name), note(unread), []);
	await conversation.submit(
		{
			type: "write",
			requestId: request,
			entry: {
				kind: RoutinePost.kind,
				data: { name, text, unread },
				model: [{ role: "user", content, timestamp: at }],
				// The new note covers the old one, which no request has carried yet.
				...(before ? { edits: [{ target: before.id, action: "omit" }] } : {}),
			},
		},
		context,
	);
}

/** The newest note, unless the agent has spoken since. */
async function lastNote(
	conversation: Conversation,
	context: Context,
): Promise<{ id: EntryId; posts: Posted[]; earlier: number } | undefined> {
	const { items } = await conversation.entries({}, 20, undefined, context);
	for (const entry of items) {
		if (entry.kind === AssistantEntry.kind) return undefined;
		if (RoutinePost.is(entry)) return { id: entry.id, ...entry.data.unread };
	}
	return undefined;
}

function note({ posts, earlier }: { posts: Posted[]; earlier: number }) {
	return [
		POSTED,
		...(earlier ? [`(${earlier} earlier)`] : []),
		...posts.map(
			({ name, at, text }) =>
				`${new Date(at).toISOString().slice(0, 16)}Z ${name}: ${text}`,
		),
	].join("\n");
}
