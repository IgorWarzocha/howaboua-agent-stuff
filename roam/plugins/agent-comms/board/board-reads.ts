import type { Tx } from "@earendil-works/pi-roam/v1/worker";
import { type BoardIndexValue, PostText, textKey } from "./board-engine.ts";

// One admitted pane remote. Posts are append-only with immutable UUID-keyed
// bodies. Never retain transaction objects, permissions or mutable metadata.
export class BoardReads {
	private bodies = new Map<string, string>();
	private remaining = 2_000_000;
	private selected?: {
		board: string;
		thread: string;
		count: number;
		last: string;
		offsets: number[];
	};

	async text(tx: Tx, board: string, message: string) {
		const key = textKey(board, message);
		const cached = this.bodies.get(key);
		if (cached !== undefined) return cached;
		const { text } = await tx.doc(PostText, key, null);
		if (
			text.length <= this.remaining &&
			this.bodies.size < 4096 &&
			!this.bodies.has(key)
		) {
			this.bodies.set(key, text);
			this.remaining -= text.length;
		}
		return text;
	}

	posts(
		board: string,
		posts: BoardIndexValue["posts"],
		thread: string | undefined,
	) {
		if (thread === undefined || !posts.length) return posts;
		let view = this.selected;
		if (
			!view ||
			view.board !== board ||
			view.thread !== thread ||
			posts[view.count - 1]?.message_id !== view.last
		) {
			view = { board, thread, count: 0, last: "", offsets: [] };
		}
		for (let i = view.count; i < posts.length; i++)
			if (posts[i]!.thread_id === thread) view.offsets.push(i);
		view.count = posts.length;
		view.last = posts[posts.length - 1]!.message_id;
		this.selected = view;
		return view.offsets.map((i) => posts[i]!);
	}
}
