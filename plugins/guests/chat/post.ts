// A guest's words in this chat, whether or not its agent gets a turn for them.
import type { Context, Static } from "@earendil-works/pi-roam/v1";
import type { Conversation } from "@earendil-works/pi-roam/v1/worker";
import { GuestPost, type Post } from "../contract.ts";
import { guestsPlugin } from "../plugin.ts";
import {
	submitWake,
	writeAside,
} from "../shared/roam-chat-participation/post.ts";
import type { ChatAgent } from "../shared/roam-resident/resident.ts";

export async function post(
	{ guest, name, text, request, wake, quiet }: Static<typeof Post>,
	conversation: Conversation,
	agent: ChatAgent | undefined,
	context: Context,
) {
	const author = { kind: "plugin", plugin: guestsPlugin.name, name } as const;
	const entry = {
		kind: GuestPost.kind,
		data: {
			guest,
			text,
			...(quiet ? { quiet } : {}),
			...(wake ? {} : { aside: true }),
		},
	};
	if (wake) {
		return submitWake({
			conversation,
			agent,
			author,
			text,
			entry,
			requestId: request,
			context,
		});
	}
	await writeAside({
		conversation,
		author,
		text,
		entry,
		requestId: request,
		omitModel: !!quiet,
		context,
	});
	return true;
}
