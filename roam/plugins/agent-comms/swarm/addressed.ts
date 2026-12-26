// Whom a Board post speaks to: agents it notified, names it calls, and posts it answers by ID.

const REFERENCE_CHARS = 8;

export type Speaker = { readonly agentName: string; readonly name: string };

/** Agent paths by the start of their posts' IDs, the way agents quote one. */
export function postReferences(
	posts: readonly { readonly message_id: string; readonly author: string }[],
): ReadonlyMap<string, string> {
	return new Map(
		posts.map((post) => [
			post.message_id.slice(0, REFERENCE_CHARS),
			post.author,
		]),
	);
}

/** The `speakers` a post by `author` addresses, by agent path. */
export function addressedAgents(
	post: { readonly author: string; readonly notify?: readonly string[] },
	text: string,
	speakers: readonly Speaker[],
	references: ReadonlyMap<string, string>,
): string[] {
	const known = new Set(speakers.map((speaker) => speaker.agentName));
	const found = new Set(post.notify);
	const lower = text.toLowerCase();
	for (const { agentName, name } of speakers) {
		const called = name.toLowerCase();
		if (calls(lower, `@${called}`) || calls(lower, called, ":"))
			found.add(agentName);
	}
	// IDs sit against other words ("Runtime4c5268ab"), so every position is a candidate.
	for (const [, id] of lower.matchAll(/(?=([0-9a-f]{8}))/g)) {
		const author = references.get(id!);
		if (author) found.add(author);
	}
	found.delete(post.author);
	return [...found].filter((agent) => known.has(agent));
}

/** Whether `text` has `word` on its own, directly followed by `then`. */
function calls(text: string, word: string, then = ""): boolean {
	const part = /[a-z0-9_-]/;
	for (
		let at = text.indexOf(word + then);
		at !== -1;
		at = text.indexOf(word + then, at + 1)
	) {
		const after = text[at + word.length + then.length] ?? "";
		if (part.test(text[at - 1] ?? "")) continue;
		if (then || !part.test(after)) return true;
	}
	return false;
}
