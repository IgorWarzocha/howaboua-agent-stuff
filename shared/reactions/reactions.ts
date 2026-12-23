import type { Reaction } from "./settings.ts";

export type ReactionEvent =
	| { type: "reply"; id: string }
	| { type: "selection"; id: string; data: unknown }
	| { type: "delivery"; details: unknown };

export function readReplyId(data: unknown): string | undefined {
	return data &&
		typeof data === "object" &&
		"replyId" in data &&
		typeof data.replyId === "string"
		? data.replyId
		: undefined;
}

function readReactionId(data: unknown): string | null | undefined {
	if (!data || typeof data !== "object" || !("reaction" in data))
		return undefined;
	const reaction = data.reaction;
	if (reaction === null) return null;
	return typeof reaction === "string" ? reaction : undefined;
}

function deliveredSelections(details: unknown): Set<unknown> {
	return new Set(
		details &&
			typeof details === "object" &&
			"selectionIds" in details &&
			Array.isArray(details.selectionIds)
			? details.selectionIds
			: [],
	);
}

export function projectReactions(
	events: Iterable<ReactionEvent>,
	reactions: ReadonlyMap<string, Reaction>,
) {
	const selected = new Map<string, Reaction>();
	const pending = new Map<
		string,
		{ reaction: Reaction; selectionId: string }
	>();
	const replies = new Map<string, number>();
	for (const entry of events) {
		if (entry.type === "reply") {
			replies.set(entry.id, replies.size);
		} else if (entry.type === "selection") {
			const replyId = readReplyId(entry.data);
			const reactionId = readReactionId(entry.data);
			if (
				replyId === undefined ||
				!replies.has(replyId) ||
				reactionId === undefined
			)
				continue;
			const reaction =
				reactionId === null ? undefined : reactions.get(reactionId);
			if (!reaction) {
				selected.delete(replyId);
				pending.delete(replyId);
			} else {
				selected.set(replyId, reaction);
				pending.set(replyId, { reaction, selectionId: entry.id });
			}
		} else if (pending.size && entry.type === "delivery") {
			const delivered = deliveredSelections(entry.details);
			for (const [replyId, selection] of pending) {
				if (delivered.has(selection.selectionId)) pending.delete(replyId);
			}
		}
	}
	function deliveryFor(onlyReplyId?: string, expectedSelectionId?: string) {
		const lines: string[] = [];
		const selectionIds: string[] = [];
		for (const [replyId, { reaction, selectionId }] of pending) {
			if (onlyReplyId !== undefined && replyId !== onlyReplyId) continue;
			if (
				expectedSelectionId !== undefined &&
				selectionId !== expectedSelectionId
			)
				continue;
			const position = replies.get(replyId);
			if (position === undefined) continue;
			const earlier = replies.size - position - 1;
			const target =
				earlier === 0
					? "your latest reply"
					: earlier === 1
						? "the reply before your latest"
						: `the reply ${earlier} before your latest`;
			const { icon, label } = reaction;
			lines.push(`User reaction to ${target}: ${icon} ${label}`);
			selectionIds.push(selectionId);
		}
		if (!lines.length) return undefined;
		return {
			content: lines.join("\n"),
			details: { selectionIds },
		};
	}
	function toggle(replyId: string, reactionId: string) {
		const reaction =
			selected.get(replyId)?.id === reactionId
				? undefined
				: reactions.get(reactionId);
		return {
			data: { replyId, reaction: reaction?.id ?? null },
			startTurn: reaction?.startTurn,
		};
	}
	return { selected, deliveryFor, toggle };
}
