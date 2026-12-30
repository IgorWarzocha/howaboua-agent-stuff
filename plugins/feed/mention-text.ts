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
	if (!INDENTED_RE.test(text)) return splitInline(text);
	const parts: string[] = [];
	let start = 0;
	for (const [from, to] of indentedCode(text)) {
		parts.push(...splitInline(text.slice(start, from)), text.slice(from, to));
		start = to;
	}
	parts.push(...splitInline(text.slice(start)));
	return parts;
}

const INDENTED_RE = /^(?: {4}| {0,3}\t)/m;

/**
 * Where indented code starts and ends. The server uses this too, and Roam's Markdown parser is only for the page.
 * Indented lines that continue a paragraph or a list item are text.
 */
function indentedCode(text: string): [number, number][] {
	const found: [number, number][] = [];
	let fence = "";
	let list = false;
	let before: "gap" | "text" | "code" = "gap";
	let blank = true;
	for (const { 0: line, index } of text.matchAll(/^.*$/gm)) {
		if (text.startsWith("\r\n", index - 1)) continue;
		if (!line.trim()) {
			blank = true;
			continue;
		}
		const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
		if (fence) {
			if (mark?.startsWith(fence) && !line.trim().slice(mark.length))
				fence = "";
			before = "gap";
		} else if (INDENTED_RE.test(line)) {
			const last = found.at(-1);
			if (before === "code" && last) last[1] = index + line.length;
			else if (!list && (blank || before === "gap")) {
				found.push([index, index + line.length]);
				before = "code";
			}
		} else {
			if (mark) fence = mark;
			if (/^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:\s|$)/.test(line)) list = true;
			else if (/^(?:#|>|`{3}|~{3})/.test(line)) list = false;
			else if (blank && !line.startsWith("  ")) list = false;
			before = /^ {0,3}#{1,6}(?:\s|$)/.test(line) ? "gap" : "text";
		}
		blank = false;
	}
	return found;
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
