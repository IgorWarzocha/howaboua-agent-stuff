// Pure parsing helpers for @mentions, #tags, handles, and excerpts.

const CODE_BLOCK_RE = /```[\s\S]*?```|~~~[\s\S]*?~~~/g;
const INLINE_CODE_RE = /`[^`\n]+`/g;
const MENTION_RE = /(^|[^a-zA-Z0-9._-])@([a-zA-Z0-9._-]{1,32})\b/g;
const TAG_RE = /(^|[^a-zA-Z0-9_&#])#([a-zA-Z0-9][a-zA-Z0-9_-]{0,48})\b/g;

function stripCode(text: string): string {
	return text.replace(CODE_BLOCK_RE, " ").replace(INLINE_CODE_RE, " ");
}

export function extractMentions(text: string): string[] {
	const cleaned = stripCode(text);
	const seen = new Set<string>();
	for (const match of cleaned.matchAll(MENTION_RE)) {
		const handle = match[2]?.toLowerCase().replace(/[._-]+$/, "");
		if (handle) seen.add(handle);
	}
	return [...seen];
}

export function extractTags(text: string): string[] {
	const cleaned = stripCode(text);
	const seen = new Set<string>();
	for (const match of cleaned.matchAll(TAG_RE)) {
		const tag = match[2]?.toLowerCase();
		if (tag) seen.add(tag);
	}
	return [...seen];
}

export function toHandle(name: string, fallback = "user"): string {
	const cleaned = name
		.toLowerCase()
		.replace(/[^a-z0-9._-]+/g, "-")
		.replace(/^[-._]+|[-._]+$/g, "")
		.slice(0, 32)
		.replace(/[-._]+$/, "");
	return cleaned || fallback;
}

export function excerpt(text: string, max = 160): string {
	const single = text.replace(/\s+/g, " ").trim();
	return single.length <= max ? single : `${single.slice(0, max - 1)}…`;
}

export function encodeCursor(createdAt: number, id: string): string {
	return `${createdAt}:${id}`;
}

export function decodeCursor(
	cursor: string | undefined,
): { createdAt: number; id: string } | undefined {
	if (!cursor) return undefined;
	const idx = cursor.indexOf(":");
	if (idx <= 0) return undefined;
	const createdAt = Number(cursor.slice(0, idx));
	const id = cursor.slice(idx + 1);
	if (!Number.isFinite(createdAt) || !id) return undefined;
	return { createdAt, id };
}

export function comparePostOrder(
	a: { createdAt: number; id: string },
	b: { createdAt: number; id: string },
): number {
	if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
	return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}
