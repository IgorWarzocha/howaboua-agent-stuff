// A bot's words in this chat, whether or not its agent gets a turn for them.
import type { Context, Static } from "@earendil-works/pi-roam/v1";
import { inputDraft } from "@earendil-works/pi-roam/v1/harness";
import type { Conversation } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { BotPost, BotReaction, type Post } from "../contract.ts";
import { isNod } from "../tool-copy.ts";

type Written = Extract<
	Parameters<Conversation["admit"]>[1],
	{ type: "write" }
>["entry"];

/** Puts an entry there without a turn, once, also when it is sent again after a restart. */
export const writeOnce = (
	conversation: Conversation,
	requestId: string,
	entry: Written,
	context: Context,
) =>
	conversation.commit(async (tx) => {
		if (await tx.submissionByRequest(conversation.id, requestId)) return;
		await conversation.admit(tx, { type: "write", requestId, entry });
	}, context);

export async function post(
	{ bot, name, text, request, wake }: Static<typeof Post>,
	conversation: Conversation,
	open: OpenHarness,
	context: Context,
) {
	const author = { kind: "agent", session: bot, name } as const;
	const entry = { kind: BotPost.kind, data: { bot, text } };
	if (wake) {
		await open.submit(
			undefined,
			// Into the work under way, so the agent can still use it.
			{ text, author, entry, requestId: request, whenBusy: "steer" },
			context,
		);
		return;
	}
	// For the people only. The agent has nothing to learn from it.
	if (isNod(text)) {
		const data = { bot, name, emoji: text.trim() };
		await writeOnce(
			conversation,
			request,
			{ kind: BotReaction.kind, data },
			context,
		);
		return;
	}
	const draft = inputDraft(author, text, [], entry);
	const model = [
		{ role: "user" as const, content: draft.content, timestamp: Date.now() },
	];
	await writeOnce(conversation, request, { ...draft.entry, model }, context);
}
