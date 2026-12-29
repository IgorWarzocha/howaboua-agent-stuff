// A single capture keeps protected spans at odd indices when splitting post text.
export const CODE_LINK_OR_URL_RE =
	/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|\[(?:\\.|[^[\]\\])*\]\((?:\\.|[^()\\]|\([^()]*\))*\)|(?:https?:\/\/|www\.)[^\s<>`]+)/gi;
export const MENTION_TOKEN_RE =
	/(?<=^|[^a-zA-Z0-9._-])@([a-zA-Z0-9._-]{1,32})\b/g;

export function extractMentionHandles(text: string): Set<string> {
	const handles = new Set<string>();
	if (!text.includes("@")) return handles;
	const parts = text.split(CODE_LINK_OR_URL_RE);
	for (let i = 0; i < parts.length; i += 2) {
		const part = parts[i] ?? "";
		for (const match of part.matchAll(MENTION_TOKEN_RE)) {
			const handle = (match[1] ?? "").toLowerCase().replace(/[._-]+$/, "");
			if (handle) handles.add(handle);
		}
	}
	return handles;
}
