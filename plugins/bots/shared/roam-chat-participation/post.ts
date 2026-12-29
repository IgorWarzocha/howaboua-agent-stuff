// Idempotent chat posting primitives shared by Bots and Guests.
import type { Context } from "@earendil-works/pi-roam/v1";
import {
	type DrawnEntry,
	type InputAuthor,
	inputDraft,
} from "@earendil-works/pi-roam/v1/harness";
import type { Conversation } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	answersElsewhere,
	type ChatAgentLike,
	type ChatLine,
	type PageParser,
} from "./pages.ts";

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

/** Submits a wake input into a chat, choosing `followUp` when the agent is answering elsewhere. */
export async function submitWake<
	TLine extends ChatLine,
	TSpoken extends { readonly entry: number },
>(options: {
	readonly conversation: Conversation;
	readonly open: OpenHarness;
	readonly agent: ChatAgentLike | undefined;
	readonly parser: Pick<PageParser<TLine, TSpoken>, "spoken">;
	readonly author: InputAuthor;
	readonly text: string;
	readonly entry: DrawnEntry;
	readonly requestId: string;
	readonly context: Context;
}) {
	const {
		conversation,
		open,
		agent,
		parser,
		author,
		text,
		entry,
		requestId,
		context,
	} = options;
	const whenBusy = (await answersElsewhere(
		conversation,
		undefined,
		agent,
		parser,
		context,
	))
		? "followUp"
		: "steer";
	await open.submit(
		undefined,
		{ text, author, entry, requestId, whenBusy },
		context,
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
