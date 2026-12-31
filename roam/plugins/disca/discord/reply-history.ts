import type { DiscordContextLine, DiscordInboundTurn } from "./contracts.ts";
import type { DiscordRoutes } from "./inbox/routes.ts";

export function boundedQuote(text: string, directParent: boolean): string {
	const limit = directParent ? 8_000 : 1_000;
	if (text.length <= limit) return text;
	return text.slice(0, limit - 1).trimEnd() + "… [truncated]";
}

type Copy = Pick<DiscordContextLine, "body" | "senderName" | "reply" | "files">;

function coversLink(previous: Copy["reply"], current: Copy["reply"]): boolean {
	if (!previous || !current) return previous === current;
	if ("missing" in previous)
		return "missing" in current && previous.missing === current.missing;
	// A fully linked earlier message already supplies the edge at the four-hop cutoff.
	return (
		"parentId" in current &&
		previous.parentId === current.parentId &&
		(!previous.truncated || !!current.truncated)
	);
}

function sameSource(a: Copy, b: Copy): boolean {
	const files = a.files ?? [];
	return (
		a.senderName === b.senderName &&
		coversLink(a.reply, b.reply) &&
		files.length === (b.files?.length ?? 0) &&
		files.every(({ name, localPath }, index) => {
			const other = b.files?.[index];
			return other?.name === name && other.localPath === localPath;
		})
	);
}

/** One room, one sealed append sequence. A route or an older excerpt isn't evidence of a full copy. */
export class DiscordReplyHistory {
	private readonly copies = new Map<string, Copy>();

	visible(
		turn: DiscordInboundTurn,
		routes: DiscordRoutes,
	): DiscordContextLine[] {
		const parent =
			turn.reply && "parentId" in turn.reply ? turn.reply.parentId : undefined;
		const context = turn.context.filter((item, index) => {
			const handle = routes.messageHandlesById.get(item.messageId);
			if (!handle || item.kind !== "reply") return true;
			const direct = item.messageId === parent;
			// Older shared-gateway payloads have only adjacent quotes, no reply edges.
			// Keep that association; their 1,000-character previews are not full copies.
			const child = turn.context[index + 1]?.reply;
			if (
				!direct &&
				!(child && "parentId" in child && child.parentId === item.messageId)
			)
				return true;
			const previous = this.copies.get(handle);
			if (
				previous &&
				sameSource(previous, item) &&
				(previous.body === item.body ||
					(!direct &&
						boundedQuote(previous.body.replace(/\s+/gu, " "), false) ===
							item.body))
			)
				return false;
			if (direct && !item.body.endsWith("… [truncated]"))
				this.copies.set(handle, item);
			return true;
		});
		const handle = routes.messageHandlesById.get(turn.sourceMessageId);
		if (
			handle &&
			turn.sourceMessageId === turn.replyToMessageId &&
			!turn.interactionPrompt
		) {
			this.copies.set(handle, {
				senderName: turn.senderName,
				reply: turn.reply,
				body: turn.body,
				files: turn.attachments,
			});
		}
		return context;
	}
}
