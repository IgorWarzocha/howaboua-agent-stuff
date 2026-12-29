// Backtick spans close only on a run of the same length.
export const CODE_LINK_OR_URL_RE =
	/(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|~~~[\s\S]*?~~~|\[(?:\\.|[^[\]\\])*\]\((?:\\.|[^()\\]|\([^()]*\))*\)|(?:https?:\/\/|www\.)[^\s<>`]+/gi;
export const MENTION_TOKEN_RE =
	/(?<=^|[^a-zA-Z0-9._-])@([a-zA-Z0-9._-]{1,32})\b/g;

// Keep protected spans at odd indices without exposing the delimiter capture.
export function splitFeedText(text: string): string[] {
	const parts: string[] = [];
	let start = 0;
	for (const match of text.matchAll(CODE_LINK_OR_URL_RE)) {
		parts.push(text.slice(start, match.index), match[0]);
		start = match.index + match[0].length;
	}
	parts.push(text.slice(start));
	return parts;
}

export function extractMentionHandles(text: string): Set<string> {
	const handles = new Set<string>();
	if (!text.includes("@")) return handles;
	const parts = splitFeedText(text);
	for (let i = 0; i < parts.length; i += 2) {
		const part = parts[i] ?? "";
		for (const match of part.matchAll(MENTION_TOKEN_RE)) {
			const handle = (match[1] ?? "").toLowerCase().replace(/[._-]+$/, "");
			if (handle) handles.add(handle);
		}
	}
	return handles;
}
