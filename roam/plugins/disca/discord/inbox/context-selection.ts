import type { DiscordInboundTurn } from "../contracts.ts";

export function selectDiscordContext(
	turns: readonly DiscordInboundTurn[],
	hasRoute: (messageId: string) => boolean,
): DiscordInboundTurn[] {
	const currentMessageIds = new Set(
		turns.flatMap((turn) => [turn.sourceMessageId, turn.replyToMessageId]),
	);
	const includedInBatch = new Set<string>();

	return turns.map((turn) => ({
		...turn,
		context: turn.context.filter((item) => {
			// A recent preview or a distant ancestor must never hide a full parent.
			if (item.kind === "recent") {
				if (
					includedInBatch.has(item.messageId) ||
					currentMessageIds.has(item.messageId) ||
					hasRoute(item.messageId)
				) {
					return false;
				}
			}
			includedInBatch.add(item.messageId);
			return true;
		}),
	}));
}
