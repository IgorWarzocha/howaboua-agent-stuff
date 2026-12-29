// A bot's words in this chat, whether or not its agent gets a turn for them.
import type { Context, Static } from "@earendil-works/pi-roam/v1";
import type { Conversation } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import type { ChatAgent } from "../agent.ts";
import { BotPost, BotReaction, type Post } from "../contract.ts";
import {
	submitWake,
	writeAside,
	writeOnce,
} from "../shared/roam-chat-participation/post.ts";
import { isNod } from "../tool-copy.ts";
import { botParser } from "./spoken.ts";

export { writeOnce };

export async function post(
	{ bot, name, text, request, wake }: Static<typeof Post>,
	conversation: Conversation,
	open: OpenHarness,
	agent: ChatAgent | undefined,
	context: Context,
) {
	const author = { kind: "agent", session: bot, name } as const;
	const entry = {
		kind: BotPost.kind,
		data: { bot, text, ...(wake ? {} : { aside: true }) },
	};
	if (wake) {
		await submitWake({
			conversation,
			open,
			agent,
			parser: botParser,
			author,
			text,
			entry,
			requestId: request,
			context,
		});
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
	await writeAside({
		conversation,
		author,
		text,
		entry,
		requestId: request,
		context,
	});
}
