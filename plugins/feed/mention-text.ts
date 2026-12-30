// Backtick spans close only on a run of the same length.
const INLINE_RE =
	/(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|~~~[\s\S]*?~~~|\[(?:\\.|[^[\]\\])*\]\((?:\\.|[^()\\]|\([^()]*\))*\)|\[((?:\\.|[^[\]\\])*)\](?:\[((?:\\.|[^[\]\\])*)\])?|(?:https?:\/\/|www\.)[^\s<>`]+/gi;

const DEFINITION_RE =
	/^ {0,3}\[((?:\\.|[^[\]\\\r\n])+)\]:[ \t]*(?:\r?\n[ \t]*)?(?:<[^>\r\n]*>|\S+)(?:[ \t]+(?:"[^"\r\n]*"|'[^'\r\n]*'|\([^()\r\n]*\)))?[ \t]*$/gm;
const referenceKey = (label: string) =>
	label.trim().replace(/\s+/g, " ").toLowerCase();

// Markdown consumes backslashes in pairs. Only an odd run escapes a token.
export const MENTION_TOKEN_RE =
	/(?=@)(?<=^|[^a-zA-Z0-9._-])(?<=(?<!\\)(?:\\\\)*)@([a-zA-Z0-9._-]{1,32})\b/g;

export const TAG_TOKEN_RE =
	/(?=#)(?<![a-zA-Z0-9_&#])(?<=(?<!\\)(?:\\\\)*)#([a-zA-Z0-9][a-zA-Z0-9_-]{0,48})\b/g;

// Trimming the first line of a code block would turn its examples into live mentions.
export function trimPostText(text: string): string {
	const body = text.trimEnd().replace(/^(?:[ \t]*\r?\n)+/, "");
	return /^(?: {4}| {0,3}\t)/.test(body) ? body : body.trimStart();
}

// Keep protected spans at odd indices without exposing the delimiter capture.
export function splitFeedText(text: string): string[] {
	const blocks =
		INDENTED_RE.test(text) || FENCE_RE.test(text) || LIST_ITEM.test(text)
			? codeBlocks(text)
			: [];
	const references = new Set<string>();
	const hasDefinitions = text.includes("]:");
	const regions: [number, number][] = [];
	let start = 0;
	function collect(end: number) {
		if (!hasDefinitions) return;
		for (const match of text.slice(start, end).matchAll(DEFINITION_RE)) {
			const label = referenceKey(match[1]!);
			if (!label) continue;
			references.add(label);
			const from = start + match.index;
			regions.push([from, from + match[0].length]);
		}
	}
	for (const block of blocks) {
		collect(block[0]);
		regions.push(block);
		start = block[1];
	}
	collect(text.length);
	const parts: string[] = [];
	start = 0;
	for (const [from, to] of regions) {
		parts.push(
			...splitInline(text.slice(start, from), references),
			text.slice(from, to),
		);
		start = to;
	}
	parts.push(...splitInline(text.slice(start), references));
	return parts;
}

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/m;
const INDENTED_RE = /^(?: {4}| {0,3}\t)/m;
const LIST_ITEM = /^( {0,3}(?:[-+*]|\d{1,9}[.)]))( +|$)/m;

// List content starts after the marker and one to four spaces. With more
// padding, only the first space belongs to the marker; the rest starts code.
function listContent(line: string, columns: number[]) {
	const expanded = line.replace(/^[ \t]+/, (prefix) => {
		let width = 0;
		for (const char of prefix) width += char === "\t" ? 4 - (width % 4) : 1;
		return " ".repeat(width);
	});
	const indent = expanded.length - expanded.trimStart().length;
	while (columns.length && columns.at(-1)! > indent) columns.pop();
	let offset = columns.at(-1) ?? 0;
	let content = expanded.slice(offset);
	const marker = LIST_ITEM.exec(content);
	if (marker) {
		const padding = marker[2]!.length;
		offset += marker[1]!.length + (padding > 4 ? 1 : padding || 1);
		columns.push(offset);
		content = expanded.slice(offset);
	}
	return { content, startsItem: !!marker };
}

/**
 * Where fenced and indented code starts and ends. The server uses this too, and Roam's Markdown parser is only for the page.
 * Indented lines that continue a paragraph or a list item are text.
 */
function codeBlocks(text: string): [number, number][] {
	const found: [number, number][] = [];
	let fence = "";
	let fenceStart = 0;
	const listColumns: number[] = [];
	let before: "gap" | "text" | "code" = "gap";
	let blank = true;
	for (const { 0: line, index } of text.matchAll(/^.*$/gm)) {
		if (text.startsWith("\r\n", index - 1)) continue;
		if (!line.trim()) {
			blank = true;
			continue;
		}
		const { content, startsItem } = fence
			? { content: line, startsItem: false }
			: listContent(line, listColumns);
		const mark = FENCE_RE.exec(line)?.[1];
		if (fence) {
			if (mark?.startsWith(fence) && !line.trim().slice(mark.length)) {
				found.push([fenceStart, index + line.length]);
				fence = "";
			}
			before = "gap";
		} else if (INDENTED_RE.test(content)) {
			const last = found.at(-1);
			if (!startsItem && before === "code" && last)
				last[1] = index + line.length;
			else if (startsItem || blank || before === "gap") {
				found.push([index, index + line.length]);
				before = "code";
			}
		} else {
			if (
				mark &&
				!(
					mark.startsWith("`") &&
					line.trimStart().slice(mark.length).includes("`")
				)
			) {
				fence = mark;
				fenceStart = index;
			}
			before = /^ {0,3}#{1,6}(?:\s|$)/.test(content) ? "gap" : "text";
		}
		blank = false;
	}
	if (fence) found.push([fenceStart, text.length]);
	return found;
}

function splitInline(text: string, references: ReadonlySet<string>): string[] {
	const parts: string[] = [];
	let start = 0;
	const inline = new RegExp(INLINE_RE);
	for (let match = inline.exec(text); match; match = inline.exec(text)) {
		const label = match[3] || match[2];
		if (label !== undefined && !references.has(referenceKey(label))) {
			// Ordinary brackets can still contain inline code or a URL.
			inline.lastIndex = match.index + 1;
			continue;
		}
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
