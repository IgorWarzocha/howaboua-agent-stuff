// Non-destructive link overlay over Roam's native DocumentView using CSS Custom Highlights.
// Highlights both [[wikilinks]] and relative Markdown links [Label](target.md) that Elanor renders as plain text,
// with zero DOM mutations inside [data-markdown-documents-text] so native Comment ranges stay intact.
import { type RefObject, useEffect, useRef } from "react";
import type { OutgoingLink } from "../contract.ts";

const RESOLVED_HL = "howaboua-vault-wikilink";
const GHOST_HL = "howaboua-vault-wikilink-ghost";
const BLOCK_ATTR = "data-markdown-documents-block";
const BLOCK_END_ATTR = "data-markdown-documents-block-end";
const WIKILINK_RE = /(!)?\[\[([^\]\n]+)\]\]/g;
const MD_LINK_RE = /(?<!!)\[([^\]\n]+)\]\(([^)\n]+)\)/g;
const INLINE_CODE_RE = /(`+)([\s\S]*?)\1/g;
const FENCE_RE = /^\s*(?:```|~~~)/;
const EXTERNAL_SCHEME_RE = /^(?:https?|mailto|tel|data|javascript):/i;
const SKIP_TAGS = new Set(["CODE", "PRE", "A", "BUTTON", "SCRIPT", "STYLE"]);

export interface WikilinkSpan {
	readonly range: Range;
	readonly targetRaw: string;
	readonly subpath?: string;
	readonly targetId: string | null;
	readonly resolved: boolean;
	readonly isEmbed: boolean;
}

interface ParsedBlockLink {
	readonly index: number;
	readonly end: number;
	readonly visible: string;
	readonly targetRaw: string;
	readonly subpath?: string;
	readonly isEmbed: boolean;
}

interface TextSegment {
	readonly node: Text;
	readonly start: number;
	readonly end: number;
}

function safeDecode(raw: string): string {
	try {
		return decodeURIComponent(raw);
	} catch {
		return raw;
	}
}

function parseWikilinkInner(inner: string): {
	targetRaw: string;
	subpath?: string;
} {
	const pipeIdx = inner.indexOf("|");
	const ref = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
	const hashIdx = ref.indexOf("#");
	if (hashIdx >= 0) {
		const targetRaw = ref.slice(0, hashIdx).trim();
		const subpath = ref.slice(hashIdx + 1).trim();
		return subpath ? { targetRaw, subpath } : { targetRaw };
	}
	return { targetRaw: ref };
}

function parseMdDestination(rawDest: string): {
	targetRaw: string;
	subpath?: string;
} | null {
	let trimmed = rawDest.trim();
	if (!trimmed) return null;
	if (trimmed.startsWith("<")) {
		const closeIdx = trimmed.indexOf(">");
		if (closeIdx > 1) {
			trimmed = trimmed.slice(1, closeIdx).trim();
		}
	} else {
		const wsIdx = trimmed.search(/\s/);
		if (wsIdx >= 0) trimmed = trimmed.slice(0, wsIdx);
	}
	if (!trimmed || EXTERNAL_SCHEME_RE.test(trimmed)) return null;
	const hashIdx = trimmed.indexOf("#");
	if (hashIdx >= 0) {
		const targetRaw = trimmed.slice(0, hashIdx).trim();
		const subpath = trimmed.slice(hashIdx + 1).trim();
		return subpath ? { targetRaw, subpath } : { targetRaw };
	}
	return { targetRaw: trimmed };
}

function stripInlineFormatting(raw: string): string {
	return raw
		.replace(/\\([\\`*_{}[\]()#+\-.!~])/g, "$1")
		.replace(/`([^`]*)`/g, "$1")
		.replace(/(\*\*|__|~~)/g, "")
		.replace(/([*_])/g, "");
}

function maskInlineCode(blockMd: string): string {
	return blockMd.replace(INLINE_CODE_RE, (m) => " ".repeat(m.length));
}

function parseBlockLinks(blockMd: string): ParsedBlockLink[] {
	if (FENCE_RE.test(blockMd)) return [];
	const masked = maskInlineCode(blockMd);
	const rawMatches: ParsedBlockLink[] = [];

	WIKILINK_RE.lastIndex = 0;
	for (
		let match = WIKILINK_RE.exec(masked);
		match !== null;
		match = WIKILINK_RE.exec(masked)
	) {
		const inner = blockMd.slice(
			match.index + (match[1] ? 3 : 2),
			match.index + match[0].length - 2,
		);
		const { targetRaw, subpath } = parseWikilinkInner(inner);
		if (!targetRaw && !subpath) continue;
		rawMatches.push({
			index: match.index,
			end: match.index + match[0].length,
			visible: match[0],
			targetRaw,
			...(subpath ? { subpath } : {}),
			isEmbed: Boolean(match[1]),
		});
	}

	MD_LINK_RE.lastIndex = 0;
	for (
		let match = MD_LINK_RE.exec(masked);
		match !== null;
		match = MD_LINK_RE.exec(masked)
	) {
		const labelLen = match[1]?.length ?? 0;
		const destLen = match[2]?.length ?? 0;
		const label = blockMd.slice(match.index + 1, match.index + 1 + labelLen);
		const destStart = match.index + 3 + labelLen;
		const destRaw = blockMd.slice(destStart, destStart + destLen);
		const parsedDest = parseMdDestination(destRaw);
		if (!parsedDest) continue;
		if (!parsedDest.targetRaw && !parsedDest.subpath) continue;
		const visible = stripInlineFormatting(label).trim();
		if (!visible) continue;
		rawMatches.push({
			index: match.index,
			end: match.index + match[0].length,
			visible,
			targetRaw: parsedDest.targetRaw,
			...(parsedDest.subpath ? { subpath: parsedDest.subpath } : {}),
			isEmbed: false,
		});
	}

	rawMatches.sort((a, b) => a.index - b.index || b.end - a.end);
	const out: ParsedBlockLink[] = [];
	let lastEnd = -1;
	for (const m of rawMatches) {
		if (m.index < lastEnd) continue;
		out.push(m);
		lastEnd = m.end;
	}
	return out;
}

function shouldSkipTextNode(node: Text, stopAt: Element): boolean {
	let cur: Node | null = node.parentNode;
	while (cur && cur !== stopAt) {
		if (cur instanceof Element && SKIP_TAGS.has(cur.tagName)) return true;
		cur = cur.parentNode;
	}
	return false;
}

function collectBlockTextSegments(
	textRoot: HTMLElement,
	startMarker: Element,
	endMarker: Element | undefined,
): { segments: TextSegment[]; joined: string } {
	const doc = textRoot.ownerDocument;
	const walker = doc.createTreeWalker(textRoot, NodeFilter.SHOW_TEXT);
	walker.currentNode = startMarker;
	const segments: TextSegment[] = [];
	let joined = "";

	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		if (
			endMarker &&
			endMarker.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING
		) {
			break;
		}
		const textNode = node as Text;
		if (shouldSkipTextNode(textNode, textRoot)) continue;
		const val = textNode.nodeValue ?? "";
		if (!val) continue;
		const start = joined.length;
		joined += val;
		segments.push({ node: textNode, start, end: joined.length });
	}
	return { segments, joined };
}

function pointAt(
	segments: readonly TextSegment[],
	index: number,
	preferEnd: boolean,
): { node: Text; offset: number } | undefined {
	for (const seg of segments) {
		if (preferEnd ? index <= seg.end : index < seg.end) {
			if (index >= seg.start) {
				return { node: seg.node, offset: index - seg.start };
			}
		}
	}
	const last = segments.at(-1);
	if (last && index === last.end) {
		return { node: last.node, offset: last.end - last.start };
	}
	return undefined;
}

function findVisibleRange(
	joined: string,
	visible: string,
	searchFrom: number,
): { start: number; end: number } | null {
	const exact = joined.indexOf(visible, searchFrom);
	if (exact >= 0) {
		return { start: exact, end: exact + visible.length };
	}
	// Fallback: case-insensitive match with collapsed whitespace.
	const slice = joined.slice(searchFrom);
	const escaped = visible
		.trim()
		.split(/\s+/)
		.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
		.join("\\s+");
	if (!escaped) return null;
	const re = new RegExp(escaped, "i");
	const m = re.exec(slice);
	if (!m) return null;
	return {
		start: searchFrom + m.index,
		end: searchFrom + m.index + m[0].length,
	};
}

function buildOutgoingLookup(outgoing: readonly OutgoingLink[]) {
	const byTarget = new Map<string, OutgoingLink>();
	const byLabel = new Map<string, OutgoingLink>();

	const addTargetKey = (key: string, link: OutgoingLink) => {
		const low = key.trim().toLowerCase();
		if (!low) return;
		if (!byTarget.has(low)) byTarget.set(low, link);
		const hashIdx = low.indexOf("#");
		if (hashIdx > 0) {
			const base = low.slice(0, hashIdx).trim();
			if (base && !byTarget.has(base)) byTarget.set(base, link);
		}
	};

	for (const link of outgoing) {
		addTargetKey(link.targetRaw, link);
		const decoded = safeDecode(link.targetRaw);
		if (decoded !== link.targetRaw) addTargetKey(decoded, link);
		const labelKey = link.label.trim().toLowerCase();
		if (labelKey && !byLabel.has(labelKey)) byLabel.set(labelKey, link);
	}

	return { byTarget, byLabel };
}

function resolveOutgoing(
	targetRaw: string,
	subpath: string | undefined,
	visible: string,
	currentNoteId: string,
	byTarget: ReadonlyMap<string, OutgoingLink>,
	byLabel: ReadonlyMap<string, OutgoingLink>,
): { targetId: string | null; resolved: boolean } {
	if (!targetRaw && subpath) {
		return { targetId: currentNoteId, resolved: true };
	}
	const decoded = safeDecode(targetRaw);
	const fullKey = subpath
		? `${targetRaw}#${subpath}`.toLowerCase()
		: targetRaw.toLowerCase();
	const decodedFullKey = subpath
		? `${decoded}#${subpath}`.toLowerCase()
		: decoded.toLowerCase();
	const entry =
		byTarget.get(fullKey) ??
		byTarget.get(decodedFullKey) ??
		byTarget.get(targetRaw.toLowerCase()) ??
		byTarget.get(decoded.toLowerCase()) ??
		byLabel.get(visible.trim().toLowerCase());
	return {
		targetId: entry?.targetId ?? null,
		resolved: Boolean(entry?.resolved && entry.targetId),
	};
}

function collectFallbackWikilinkSpans(
	textRoot: HTMLElement,
	currentNoteId: string,
	byTarget: ReadonlyMap<string, OutgoingLink>,
	byLabel: ReadonlyMap<string, OutgoingLink>,
): WikilinkSpan[] {
	const spans: WikilinkSpan[] = [];
	const doc = textRoot.ownerDocument;
	const walker = doc.createTreeWalker(textRoot, NodeFilter.SHOW_TEXT);

	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		const textNode = node as Text;
		if (shouldSkipTextNode(textNode, textRoot)) continue;
		const text = textNode.nodeValue ?? "";
		if (!text.includes("[[")) continue;

		WIKILINK_RE.lastIndex = 0;
		for (
			let match = WIKILINK_RE.exec(text);
			match !== null;
			match = WIKILINK_RE.exec(text)
		) {
			const inner = match[2] ?? "";
			const { targetRaw, subpath } = parseWikilinkInner(inner);
			if (!targetRaw && !subpath) continue;
			const range = doc.createRange();
			range.setStart(textNode, match.index);
			range.setEnd(textNode, match.index + match[0].length);
			const { targetId, resolved } = resolveOutgoing(
				targetRaw,
				subpath,
				match[0],
				currentNoteId,
				byTarget,
				byLabel,
			);
			spans.push({
				range,
				targetRaw,
				...(subpath ? { subpath } : {}),
				targetId,
				resolved,
				isEmbed: Boolean(match[1]),
			});
		}
	}
	return spans;
}

export function nativeBlockAt(
	root: HTMLElement,
	offset: number,
): Element | null {
	const markers = root.querySelectorAll(
		`[data-markdown-documents-text] [${BLOCK_ATTR}][${BLOCK_END_ATTR}]`,
	);
	for (const marker of markers) {
		if (
			Number(marker.getAttribute(BLOCK_ATTR)) <= offset &&
			offset < Number(marker.getAttribute(BLOCK_END_ATTR))
		) {
			// The source marker is hidden. Its next sibling is the rendered block.
			const block = marker.nextElementSibling;
			return block && !block.hasAttribute(BLOCK_ATTR) ? block : null;
		}
	}
	return null;
}

function collectWikilinkSpans(
	root: HTMLElement,
	markdown: string,
	outgoing: readonly OutgoingLink[],
	currentNoteId: string,
): WikilinkSpan[] {
	const textRoot = root.querySelector<HTMLElement>(
		"[data-markdown-documents-text]",
	);
	if (!textRoot) return [];

	const { byTarget, byLabel } = buildOutgoingLookup(outgoing);
	const normalizedMd = markdown.replaceAll("\r\n", "\n");
	const markers = [...textRoot.querySelectorAll(`[${BLOCK_ATTR}]`)];

	if (markers.length === 0 || !normalizedMd) {
		return collectFallbackWikilinkSpans(
			textRoot,
			currentNoteId,
			byTarget,
			byLabel,
		);
	}

	const spans: WikilinkSpan[] = [];
	const doc = textRoot.ownerDocument;

	for (let i = 0; i < markers.length; i++) {
		const marker = markers[i]!;
		const from = Number(marker.getAttribute(BLOCK_ATTR));
		const to = Number(marker.getAttribute(BLOCK_END_ATTR));
		if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) continue;

		const links = parseBlockLinks(normalizedMd.slice(from, to));
		if (links.length === 0) continue;

		const { segments, joined } = collectBlockTextSegments(
			textRoot,
			marker,
			markers[i + 1],
		);
		if (segments.length === 0) continue;

		let searchFrom = 0;
		for (const link of links) {
			const found = findVisibleRange(joined, link.visible, searchFrom);
			if (!found) continue;
			searchFrom = found.end;

			const startPt = pointAt(segments, found.start, false);
			const endPt = pointAt(segments, found.end, true);
			if (!startPt || !endPt) continue;

			const range = doc.createRange();
			range.setStart(startPt.node, startPt.offset);
			range.setEnd(endPt.node, endPt.offset);

			const { targetId, resolved } = resolveOutgoing(
				link.targetRaw,
				link.subpath,
				link.visible,
				currentNoteId,
				byTarget,
				byLabel,
			);
			spans.push({
				range,
				targetRaw: link.targetRaw,
				...(link.subpath ? { subpath: link.subpath } : {}),
				targetId,
				resolved,
				isEmbed: link.isEmbed,
			});
		}
	}

	return spans;
}

export function hitTestWikilink(
	spans: readonly WikilinkSpan[],
	clientX: number,
	clientY: number,
): WikilinkSpan | null {
	for (const span of spans) {
		const rects = span.range.getClientRects();
		for (let i = 0; i < rects.length; i++) {
			const r = rects[i]!;
			if (
				r.width > 0 &&
				r.height > 0 &&
				clientX >= r.left &&
				clientX <= r.right &&
				clientY >= r.top &&
				clientY <= r.bottom
			) {
				return span;
			}
		}
	}
	return null;
}

function registerHighlights(
	name: string,
	ranges: readonly Range[],
): () => void {
	if (
		ranges.length === 0 ||
		typeof CSS === "undefined" ||
		!("highlights" in CSS)
	) {
		return () => {};
	}
	const hl = CSS.highlights.get(name) ?? new Highlight();
	CSS.highlights.set(name, hl);
	for (const r of ranges) hl.add(r);
	return () => {
		for (const r of ranges) hl.delete(r);
		if (hl.size === 0 && CSS.highlights.get(name) === hl) {
			CSS.highlights.delete(name);
		}
	};
}

export function useDocumentWikilinkOverlay({
	containerRef,
	markdown,
	outgoing,
	noteId,
	onExitEdit,
}: {
	readonly containerRef: RefObject<HTMLElement | null>;
	readonly markdown: string;
	readonly outgoing: readonly OutgoingLink[];
	readonly noteId: string;
	readonly onExitEdit: () => void;
}): RefObject<readonly WikilinkSpan[]> {
	const spansRef = useRef<readonly WikilinkSpan[]>([]);
	const onExitEditRef = useRef(onExitEdit);

	useEffect(() => {
		onExitEditRef.current = onExitEdit;
	}, [onExitEdit]);

	useEffect(() => {
		const container = containerRef.current;
		if (!container) return;

		let clearResolved = () => {};
		let clearGhost = () => {};
		let wasEditing = Boolean(
			container.querySelector("[data-markdown-documents-editing]"),
		);

		const sync = () => {
			clearResolved();
			clearGhost();
			clearResolved = () => {};
			clearGhost = () => {};

			const isEditing = Boolean(
				container.querySelector("[data-markdown-documents-editing]"),
			);
			if (wasEditing && !isEditing) {
				onExitEditRef.current();
			}
			wasEditing = isEditing;

			if (isEditing) {
				spansRef.current = [];
				return;
			}

			const spans = collectWikilinkSpans(container, markdown, outgoing, noteId);
			spansRef.current = spans;
			const resolvedRanges: Range[] = [];
			const ghostRanges: Range[] = [];
			for (const span of spans) {
				if (span.resolved) resolvedRanges.push(span.range);
				else ghostRanges.push(span.range);
			}
			clearResolved = registerHighlights(RESOLVED_HL, resolvedRanges);
			clearGhost = registerHighlights(GHOST_HL, ghostRanges);
		};

		sync();
		const observer = new MutationObserver(sync);
		observer.observe(container, {
			childList: true,
			subtree: true,
			characterData: true,
		});

		return () => {
			observer.disconnect();
			clearResolved();
			clearGhost();
			spansRef.current = [];
		};
	}, [containerRef, markdown, noteId, outgoing]);

	return spansRef;
}
