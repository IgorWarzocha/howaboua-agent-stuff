import type {
	SessionEntry,
	SessionMessageEntry,
} from "@earendil-works/pi-coding-agent";
import type { Reaction } from "./shared/settings.ts";
import { projectReactions, type ReactionEvent } from "./shared/reactions.ts";

export const REPLY_ROW = "pi-reactions-reply";
export const REACTION_ENTRY = "pi-reactions-reaction";
const REACTION_MESSAGE = "pi-reactions-delivery";

export function isFinishedReply(
	message: SessionMessageEntry["message"],
): boolean {
	return (
		message.role === "assistant" &&
		(message.stopReason === "stop" || message.stopReason === "length") &&
		message.content.some(
			(part) => part.type === "text" && /\S/u.test(part.text),
		)
	);
}

function* reactionEvents(
	branch: readonly SessionEntry[],
): Iterable<ReactionEvent> {
	for (const entry of branch) {
		if (entry.type === "message" && isFinishedReply(entry.message))
			yield { type: "reply", id: entry.id };
		else if (entry.type === "custom" && entry.customType === REACTION_ENTRY)
			yield { type: "selection", id: entry.id, data: entry.data };
		else if (
			entry.type === "custom_message" &&
			entry.customType === REACTION_MESSAGE
		)
			yield { type: "delivery", details: entry.details };
	}
}

export function branchReactions(
	branch: readonly SessionEntry[],
	reactions: ReadonlyMap<string, Reaction>,
) {
	const { selected, toggle, deliveryFor } = projectReactions(
		reactionEvents(branch),
		reactions,
	);
	function messageFor(replyId?: string, expectedSelectionId?: string) {
		const delivery = deliveryFor(replyId, expectedSelectionId);
		if (delivery)
			return { customType: REACTION_MESSAGE, display: false, ...delivery };
	}
	return { selected, toggle, messageFor };
}
