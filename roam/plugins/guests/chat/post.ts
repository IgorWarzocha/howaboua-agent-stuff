// A guest's words in this chat, whether or not its agent gets a turn for them.
import type { Context, Static } from "@earendil-works/pi-roam/v1";
import { inputDraft } from "@earendil-works/pi-roam/v1/harness";
import type { Conversation } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { GuestPost, type Post } from "../contract.ts";
import { guestsPlugin } from "../plugin.ts";

export async function post(
	{ guest, name, text, request, wake, quiet }: Static<typeof Post>,
	conversation: Conversation,
	open: OpenHarness,
	context: Context,
) {
	const author = { kind: "plugin", plugin: guestsPlugin.name, name } as const;
	const entry = {
		kind: GuestPost.kind,
		data: { guest, text, ...(quiet ? { quiet } : {}) },
	};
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
	const model = [
		{ role: "user" as const, content: draft.content, timestamp: Date.now() },
	];
	// Once, also when it is sent again after a restart.
	await conversation.commit(async (tx) => {
		if (await tx.submissionByRequest(conversation.id, request)) return;
		await conversation.admit(tx, {
			type: "write",
			requestId: request,
			entry: quiet ? draft.entry : { ...draft.entry, model },
		});
	}, context);
}
