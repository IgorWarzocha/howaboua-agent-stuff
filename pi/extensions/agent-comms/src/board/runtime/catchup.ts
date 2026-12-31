import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { BoardAwareness } from "../awareness.js";
import { binding } from "../identity.js";
import type { BoardEnvelope } from "../protocol.js";

export function unreadBoardUpdates(posts: readonly { thread_id: string }[]) {
	const threads = new Set(posts.map((post) => post.thread_id));
	return threads.size
		? `\n\nUnread Board updates. Read task-relevant threads: ${[...threads]
				.map((thread) => JSON.stringify({ action: "read", thread }))
				.join("; ")}`
		: "";
}

/** Validates unread responses against the still-selected membership before acceptance. */
export class BoardCatchup {
	private readonly awareness: BoardAwareness;
	private readonly request: (
		ctx: ExtensionContext,
		request: BoardEnvelope,
	) => Promise<unknown>;
	private readonly availability: (
		ctx: ExtensionContext,
		error?: unknown,
	) => void;
	constructor(
		awareness: BoardAwareness,
		request: (
			ctx: ExtensionContext,
			request: BoardEnvelope,
		) => Promise<unknown>,
		availability: (ctx: ExtensionContext, error?: unknown) => void,
	) {
		this.awareness = awareness;
		this.request = request;
		this.availability = availability;
	}
	async read(
		ctx: ExtensionContext,
	): Promise<{ content: string; accepted: () => void }> {
		const empty = { content: "", accepted: () => {} };
		const own = binding(ctx);
		if (!own.enabled) return empty;
		try {
			const result = await this.request(ctx, {
				operation: "board-catchup",
				caller: own,
				seen: this.awareness.seen(ctx),
			});
			if (
				!Array.isArray(result) ||
				!result.every(
					(post) =>
						post &&
						typeof post.message_id === "string" &&
						typeof post.thread_id === "string",
				)
			)
				throw new Error("Invalid board catch-up response");
			if (
				!binding(ctx).enabled ||
				binding(ctx).sessionId !== own.sessionId ||
				binding(ctx).boardId !== own.boardId ||
				binding(ctx).agentName !== own.agentName
			)
				return empty;
			this.availability(ctx);
			return {
				content: unreadBoardUpdates(result),
				accepted: () =>
					this.awareness.markSeen(
						ctx,
						result.map((post) => post.message_id),
					),
			};
		} catch (error) {
			this.availability(ctx, error);
			return empty;
		}
	}
}
