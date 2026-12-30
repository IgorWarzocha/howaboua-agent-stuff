import type { Context } from "@earendil-works/pi-roam/v1";
import {
	conversationId,
	type ConversationKey,
	inputDraft,
} from "@earendil-works/pi-roam/v1/harness";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { author } from "../author.ts";
import { submitHome } from "../shared/roam-home/worker.ts";

export async function steerWake(
	open: OpenHarness,
	main: ConversationKey,
	name: string,
	text: string,
	requestId: string,
	ctx: Context,
) {
	const conversation = await open.durable.conversation(
		conversationId(main),
		ctx,
	);
	if (!conversation) throw new Error("The conversation is gone");
	await submitHome(
		conversation,
		{ ...inputDraft(author(name), text, []), requestId },
		ctx,
	);
}
