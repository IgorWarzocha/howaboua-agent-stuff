// Idempotent chat posting primitives shared by Bots and Guests.
import type { Context } from "@earendil-works/pi-roam/v1";
import {
	type DrawnEntry,
	type InputAuthor,
	inputDraft,
} from "@earendil-works/pi-roam/v1/harness";
import type { Conversation } from "@earendil-works/pi-roam/v1/worker";
import { tryHome } from "../roam-home/worker.ts";
import type { ChatAgentLike } from "./pages.ts";

export type WrittenEntry = Extract<
	Parameters<Conversation["admit"]>[1],
	{ type: "write" }
>["entry"];

/** Puts an entry in a conversation without a turn, once, also when retried after a restart. */
export const writeOnce = (
	conversation: Conversation,
	requestId: string,
	entry: WrittenEntry,
	context: Context,
) =>
	conversation.commit(async (tx) => {
		if (await tx.submissionByRequest(conversation.id, requestId)) return;
		await conversation.admit(tx, { type: "write", requestId, entry });
	}, context);

/** The sender retains the post in its outbox while another chat owns the answer. */
export function submitWake(options: {
	readonly conversation: Conversation;
	readonly agent: ChatAgentLike | undefined;
	readonly author: InputAuthor;
	readonly text: string;
	readonly entry: DrawnEntry;
	readonly requestId: string;
	readonly context: Context;
}) {
	const { conversation, agent, author, text, entry, requestId, context } =
		options;
	return tryHome(
		conversation,
		{ ...inputDraft(author, text, [], entry), requestId },
		context,
		agent?.outside,
	);
}

/** Writes an aside entry without starting a turn (optionally omitting model visibility). */
export async function writeAside(options: {
	readonly conversation: Conversation;
	readonly author: InputAuthor;
	readonly text: string;
	readonly entry: DrawnEntry;
	readonly requestId: string;
	readonly omitModel?: boolean;
	readonly context: Context;
}) {
	const {
		conversation,
		author,
		text,
		entry,
		requestId,
		omitModel = false,
		context,
	} = options;
	const draft = inputDraft(author, text, [], entry);
	const model = [
		{ role: "user" as const, content: draft.content, timestamp: Date.now() },
	];
	await writeOnce(
		conversation,
		requestId,
		omitModel ? draft.entry : { ...draft.entry, model },
		context,
	);
}
