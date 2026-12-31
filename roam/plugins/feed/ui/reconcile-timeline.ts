import type { Post, TimelinePage } from "../contract.ts";
import { comparePostOrder, encodeCursor } from "../server/parse.ts";

// A suspended tab can miss more than one page. Stop at the loaded boundary
// even if that particular post has since been removed or muted.
export async function refreshTimeline(
	loadedBoundary: () => Post | undefined,
	read: (before?: string) => Promise<TimelinePage>,
) {
	const first = await read();
	const posts = [...first.posts];
	let cursor = first.nextCursor;
	while (cursor) {
		const boundary = loadedBoundary();
		const last = posts.at(-1);
		if (!boundary || !last || comparePostOrder(last, boundary) >= 0) break;
		const next = await read(cursor);
		posts.push(...next.posts);
		cursor = next.nextCursor;
	}
	// Don't add another page of history on each arrival that shifted the page breaks.
	const boundary = loadedBoundary();
	if (boundary) {
		const beyond = posts.findIndex(
			(post) => comparePostOrder(post, boundary) > 0,
		);
		if (beyond > 0) {
			posts.length = beyond;
			const last = posts[beyond - 1]!;
			cursor = encodeCursor(last.createdAt, last.id);
		}
	}
	return { ...first, posts, nextCursor: cursor };
}

// The filtered query covered the loaded range. Only its results still belong here.
export function reconcileTimeline(
	current: readonly Post[],
	fresh: readonly Post[],
	head: Post | undefined,
) {
	const visible = new Set(current.map((post) => post.id));
	const incoming: Post[] = [];
	const merged: Post[] = [];
	for (const post of fresh) {
		if (head && !visible.has(post.id) && comparePostOrder(post, head) < 0)
			incoming.push(post);
		else merged.push(post);
	}
	return { incoming, merged };
}

export function prependPosts(
	current: readonly Post[],
	incoming: readonly Post[],
) {
	const seen = new Set(current.map((p) => p.id));
	return [...incoming.filter((p) => !seen.has(p.id)), ...current].sort(
		comparePostOrder,
	);
}
