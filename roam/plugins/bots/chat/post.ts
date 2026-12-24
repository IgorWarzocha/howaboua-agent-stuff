// A bot's words in this chat, whether or not its agent gets a turn for them.
import type { Context, Static } from "@earendil-works/pi-roam/v1";
import { inputDraft } from "@earendil-works/pi-roam/v1/harness";
import type { Conversation } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { BotPost, type Post } from "../contract.ts";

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
	const draft = inputDraft(author, text, [], entry);
	await conversation.commit(async (tx) => {
		// Sent again after a restart.
		if (await tx.submissionByRequest(conversation.id, request)) return;
		await conversation.admit(tx, {
			type: "write",
			requestId: request,
			entry: {
				...draft.entry,
				model: [
					{ role: "user", content: draft.content, timestamp: Date.now() },
				],
			},
		});
	}, context);
}
