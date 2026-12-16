import {
	type KeybindingHints,
	truncateToVisualLines,
} from "@earendil-works/pi-coding-agent";
import type { Container, Text } from "@earendil-works/pi-tui";
import {
	type RenderedImage,
	renderTextWithImages,
} from "../../ui/tool-rendering/media.ts";
import type { CodeModeRenderTheme } from "./types.js";

export type { RenderedImage } from "../../ui/tool-rendering/media.ts";

export interface RenderedToolContent {
	type: string;
	text?: string | undefined;
	data?: string | undefined;
	mimeType?: string | undefined;
}

const PREVIEW_MAX_LINES = 5;
const PREVIEW_WIDTH = 100;
const PREVIEW_MAX_TAIL_CHARS = 4_000;
const PREVIEW_ANSI_SCAN_LIMIT = 16_384;
const ESC_CSI = "\x1b[";

export function previewText(
	text: string,
	theme: CodeModeRenderTheme,
	hideBody = false,
	hints?: Partial<KeybindingHints>,
): string {
	if (!text) return "";
	if (hideBody) {
		const lines = isWhitespaceOnly(text) ? 0 : countLogicalLines(text);
		return theme.fg(
			"muted",
			`... (${lines} ${lines === 1 ? "line" : "lines"}, ${expandHint(hints)})`,
		);
	}
	if (isWhitespaceOnly(text)) return "";
	const bounded = boundPreviewTail(text);
	const preview = isWhitespaceOnly(bounded.tail)
		? {
				visualLines: Array.from({ length: PREVIEW_MAX_LINES }, () =>
					" ".repeat(PREVIEW_WIDTH),
				),
				skippedCount: 0,
			}
		: truncateToVisualLines(bounded.tail, PREVIEW_MAX_LINES, PREVIEW_WIDTH, 0);
	const skippedCount = bounded.skippedLines + preview.skippedCount;
	if (skippedCount <= 0) return preview.visualLines.join("\n");
	return `${theme.fg("muted", `... (${skippedCount} more lines, ${expandHint(hints)})`)}\n${preview.visualLines.join("\n")}`;
}

function isWhitespaceOnly(text: string): boolean {
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (
			code !== 32 &&
			code !== 9 &&
			code !== 10 &&
			code !== 13 &&
			code !== 11 &&
			code !== 12 &&
			code !== 0xa0 &&
			(code < 0x2000 || code > 0x200a) &&
			code !== 0xfeff
		)
			return false;
	}
	return true;
}

function countNewlinesRange(text: string, start: number, end: number): number {
	let count = 0;
	let pos = start;
	while (pos < end) {
		const nl = text.indexOf("\n", pos);
		if (nl === -1 || nl >= end) break;
		count += 1;
		pos = nl + 1;
	}
	return count;
}

function countLogicalLines(text: string): number {
	return countNewlinesRange(text, 0, text.length) + 1;
}

function sgrEndAt(text: string, start: number, limit: number): number {
	if (
		start + 2 >= limit ||
		text.charCodeAt(start) !== 27 ||
		text.charCodeAt(start + 1) !== 91
	)
		return -1;
	let i = start + 2;
	while (i < limit) {
		const code = text.charCodeAt(i);
		if ((code >= 48 && code <= 57) || code === 59) {
			i += 1;
			continue;
		}
		return code === 109 ? i + 1 : -1;
	}
	return -1;
}

function leadingAnsiPrefix(text: string, sliceStart: number): string {
	if (sliceStart <= 0) return "";
	const lastEsc = text.lastIndexOf(ESC_CSI, sliceStart - 1);
	if (lastEsc === -1) return "";
	if (lastEsc === 0) {
		const end = sgrEndAt(text, 0, sliceStart);
		return end > 0 ? text.slice(0, end) : "";
	}
	const reset0 = text.lastIndexOf("\x1b[0m", sliceStart - 1);
	const resetShort = text.lastIndexOf("\x1b[m", sliceStart - 1);
	let start = 0;
	if (reset0 >= resetShort && reset0 >= 0) start = reset0 + 4;
	else if (resetShort >= 0) start = resetShort + 3;
	if (sliceStart - start > PREVIEW_ANSI_SCAN_LIMIT) {
		const outerEnd = sgrEndAt(text, 0, sliceStart);
		const outer = outerEnd > 0 ? text.slice(0, outerEnd) : "";
		const lastEnd = sgrEndAt(text, lastEsc, sliceStart);
		const last = lastEnd > 0 ? text.slice(lastEsc, lastEnd) : "";
		if (outer && last && outer !== last) return `${outer}${last}`;
		return last || outer;
	}
	let prefix = "";
	while (start < sliceStart) {
		const esc = text.indexOf(ESC_CSI, start);
		if (esc === -1 || esc >= sliceStart) break;
		const end = sgrEndAt(text, esc, sliceStart);
		if (end > 0) {
			prefix += text.slice(esc, end);
			start = end;
		} else {
			start = esc + 2;
		}
	}
	return prefix;
}

function boundPreviewTail(text: string): {
	tail: string;
	skippedLines: number;
} {
	let pos = text.length;
	let foundNewlines = 0;
	while (foundNewlines < PREVIEW_MAX_LINES && pos > 0) {
		const nl = text.lastIndexOf("\n", pos - 1);
		if (nl === -1) break;
		foundNewlines += 1;
		pos = nl;
	}
	let sliceStart = 0;
	let skippedLines = 0;
	if (foundNewlines === PREVIEW_MAX_LINES) {
		sliceStart = pos + 1;
		skippedLines = countNewlinesRange(text, 0, pos) + 1;
	}
	if (text.length - sliceStart > PREVIEW_MAX_TAIL_CHARS) {
		let cut = text.length - PREVIEW_MAX_TAIL_CHARS;
		const code = text.charCodeAt(cut);
		if (code >= 0xdc00 && code <= 0xdfff && cut + 1 < text.length) cut += 1;
		const prevEsc = text.lastIndexOf(ESC_CSI, cut);
		if (prevEsc !== -1 && cut - prevEsc < 32) {
			const end = sgrEndAt(text, prevEsc, text.length);
			if (end !== -1 && end > cut) cut = end;
		}
		if (cut > sliceStart) {
			const droppedChars = cut - sliceStart;
			const droppedNewlines = countNewlinesRange(text, sliceStart, cut);
			skippedLines += Math.max(
				droppedNewlines,
				Math.ceil(droppedChars / PREVIEW_WIDTH),
			);
			sliceStart = cut;
		}
	}
	if (sliceStart === 0) return { tail: text, skippedLines: 0 };
	const prefix = leadingAnsiPrefix(text, sliceStart);
	return {
		tail: `${prefix}${text.slice(sliceStart)}`,
		skippedLines,
	};
}

export function expandHint(hints?: Partial<KeybindingHints>): string {
	return (
		hints?.keyHint?.("app.tools.expand", "to expand") ?? "expand tool details"
	);
}

export function renderTextAndImages(
	text: string,
	images: Array<RenderedToolContent & { data: string; mimeType: string }>,
	theme: CodeModeRenderTheme,
	imageCache: RenderedImage[] = [],
): Text | Container {
	return renderTextWithImages(text, images, theme, {
		paddingX: text ? 4 : 0,
		maxHeightCells: 20,
		imageCache,
	});
}
