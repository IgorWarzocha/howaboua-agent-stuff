// What starts a turn of a bot that nobody typed. Roam draws an input with an author as a message in a box. These carry
// their author for the agent only, so people see one line.
import { inputDraft } from "@earendil-works/pi-roam/v1/harness";
import type { Conversation } from "@earendil-works/pi-roam/v1/worker";
import type { Context, JsonValue, Static } from "@earendil-works/pi-roam/v1";
import { writeOnce } from "../chat/post.ts";
import type { Turn } from "../contract.ts";
import { botsPlugin } from "../plugin.ts";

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

export const startTurn = (
	conversation: Conversation,
	turn: Static<typeof Turn>,
	context: Context,
) => conversation.submit({ ...turnDraft(turn), whenBusy: "followUp" }, context);
