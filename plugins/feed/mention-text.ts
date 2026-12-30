import {
	MarkdownBlocks,
	parseBlock,
} from "@earendil-works/elanor-markdown/core";

// Backtick spans close only on a run of the same length.
const CODE_LINK_OR_URL_RE =
	/(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|~~~[\s\S]*?~~~|\[(?:\\.|[^[\]\\])*\]\((?:\\.|[^()\\]|\([^()]*\))*\)|(?:https?:\/\/|www\.)[^\s<>`]+/gi;
export const MENTION_TOKEN_RE =
	/(?<=^|[^a-zA-Z0-9._-])@([a-zA-Z0-9._-]{1,32})\b/g;

// Trimming the first line of a code block would turn its examples into live mentions.
export function trimPostText(text: string): string {
	const body = text.trimEnd().replace(/^(?:[ \t]*\r?\n)+/, "");
	return /^(?: {4}| {0,3}\t)/.test(body) ? body : body.trimStart();
}

// Keep protected spans at odd indices without exposing the delimiter capture.
export function splitFeedText(text: string): string[] {
	if (!/^(?: {4}| {0,3}\t)/m.test(text)) return splitInline(text);
	// Let the renderer distinguish code from indented list and paragraph continuations.
	const { settled, open } = new MarkdownBlocks().update(text);
	const parts: string[] = [];
	let start = 0;
	const normalized = text.replace(/\r\n?/g, "\n");
	for (const block of [...settled, ...open]) {
		if (parseBlock(block).nodes[0]?.type !== "codeBlock") continue;
		parts.push(
			...splitInline(normalized.slice(start, block.start)),
			block.source,
		);
		start = block.start + block.source.length;
	}
	parts.push(...splitInline(normalized.slice(start)));
	// MarkdownBlocks normalizes line endings. Keep the original text for the editor.
	if (normalized !== text) {
		const endings = text.matchAll(/\r\n?|\n/g);
		return parts.map((part) =>
			part.replaceAll("\n", () => endings.next().value?.[0] ?? "\n"),
		);
	}
	return parts;
}

function splitInline(text: string): string[] {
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
