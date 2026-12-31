import { type MessageData, QUERY_MAX } from "@earendil-works/pi-roam/v1";
import {
	LayersIcon,
	LinkIcon,
	OpenInNewIcon,
	ReplyIcon,
} from "@earendil-works/pi-roam/v1/web";
import { isTextField } from "@earendil-works/pi-roam/v1/web/kit";
import { quoteAt } from "./conversation.ts";
import type { Entry, Item, TextMenu } from "./menu-items.ts";
import { messages } from "./messages.ts";
import { commentItems } from "./pane-actions.ts";

type Labels = (message: MessageData) => string;
type Copy = (value: string, rich?: Range) => Promise<void>;

function copyItem(
	label: string,
	value: string,
	copy: Copy,
	rich?: Range,
): Item {
	return {
		id: "copy-text",
		label,
		icon: LayersIcon,
		pick: () => copy(value, rich),
	};
}

const CHIPS = "[data-mention-copy], [data-chip-id]";

// The Markdown editor lives in an open shadow root. The document range
// can collapse to the host even when a whole line is selected inside.
function editorRange(selection: Selection, shadow: ShadowRoot) {
	const inside = selection.getComposedRanges?.({ shadowRoots: [shadow] })[0];
	if (!inside) return selection.getRangeAt(0);
	const range = document.createRange();
	range.setStart(inside.startContainer, inside.startOffset);
	range.setEnd(inside.endContainer, inside.endOffset);
	return range;
}

// The editor virtualizes lines and the terminal soft-wraps them. Ask their
// own copy handlers for the original text, never touching the clipboard.
function nativeSelection(source: Element) {
	const buffer = new DataTransfer();
	const event = new ClipboardEvent("copy", {
		bubbles: true,
		cancelable: true,
		clipboardData: buffer,
	});
	source.dispatchEvent(event);
	return buffer.getData("text/plain");
}

// Capture before focus moves into the menu. A selection left elsewhere,
// even in another paragraph of the same reply, must not hijack this click.
function selectedAt(target: Element, event: MouseEvent) {
	if (
		target instanceof HTMLInputElement ||
		target instanceof HTMLTextAreaElement
	) {
		if (target !== document.activeElement || target.type === "password") return;
		const start = target.selectionStart;
		const end = target.selectionEnd;
		if (start === null || end === null || start === end) return;
		return {
			value: target.value.slice(start, end),
			origin: target,
			line: undefined,
			rich: undefined,
		};
	}
	const selection = window.getSelection();
	if (!selection?.rangeCount) return;
	const shadow = target.matches(
		"[data-markdown-documents-editing] [data-text-editor]",
	)
		? target.shadowRoot
		: null;
	const range = shadow
		? editorRange(selection, shadow)
		: selection.getRangeAt(0);
	if (range.collapsed) return;
	if (
		shadow
			? range.commonAncestorContainer.getRootNode() !== shadow
			: !range.intersectsNode(target)
	)
		return;
	const { clientX: x, clientY: y } = event;
	const rects = range.getClientRects();
	const pointer = event.button === 2 && (x || y);
	let line = pointer
		? Array.from(rects).find(
				(rect) =>
					x >= rect.left &&
					x <= rect.right &&
					y >= rect.top &&
					y <= rect.bottom,
			)
		: rects[0];
	// Chromium keeps the selection in the line spacing outside the glyph
	// rectangles. Only accept that space over selected text in this reply.
	if (pointer && !line && target.closest("[data-transcript-answer]")) {
		const caret = document.caretPositionFromPoint?.(x, y);
		if (caret && range.isPointInRange(caret.offsetNode, caret.offset)) {
			const height = Number.parseFloat(getComputedStyle(target).lineHeight);
			line = Array.from(rects).find(
				(rect) =>
					x >= rect.left &&
					x <= rect.right &&
					Math.abs(y - (rect.top + rect.bottom) / 2) <= height / 2,
			);
		}
	}
	if (pointer && !line) return;
	if (shadow || target.closest("[data-terminal-screen]")) {
		const source = shadow ? shadow.activeElement : target;
		const value = source && nativeSelection(source);
		if (value) return { value, origin: target, line, rich: undefined };
		return;
	}
	const node = range.commonAncestorContainer;
	const origin = node instanceof Element ? node : node.parentElement;
	if (!origin) return;
	const chips =
		origin.closest(CHIPS) ||
		Array.from(origin.querySelectorAll(CHIPS)).some((chip) =>
			range.intersectsNode(chip),
		);
	const value =
		chips && origin.closest("[data-transcript-user] p")
			? range.toString()
			: selection.toString();
	if (value || chips)
		return {
			value,
			origin,
			line,
			rich: chips ? range.cloneRange() : undefined,
		};
}

function messageText(target: Element) {
	const row = target.closest("[data-transcript-user]");
	if (
		!row ||
		row.querySelector(
			"[data-transcript-drawn], [data-transcript-agent-output], [data-transcript-quoted]",
		)
	)
		return;
	// Only plain messages have one complete paragraph. A quoted reference
	// is a shortened preview, not part of the sender's own words.
	const body = row.querySelector("p");
	if (!body) return;
	const rich = body.querySelector(CHIPS) ? document.createRange() : undefined;
	rich?.selectNodeContents(body);
	return { value: body.textContent, rich };
}

function linkItems(
	link: HTMLAnchorElement,
	label: Labels,
	copy: Copy,
): Entry[] {
	const href = link.href;
	const items: Entry[] = [
		{
			id: "copy-link",
			label: label(messages.message("copyLink")),
			icon: LinkIcon,
			pick: () => copy(href),
		},
		{
			id: "open-link",
			label: label(messages.message("newTab")),
			icon: OpenInNewIcon,
			href,
		},
	];
	const words = link.innerText.trim();
	if (words && words !== href)
		items.push(copyItem(label(messages.message("copyLabel")), words, copy));
	return items;
}

export function textMenu(
	target: Element,
	event: MouseEvent,
	label: Labels,
	copy: Copy,
): TextMenu | undefined {
	const selected = selectedAt(target, event);
	if (selected) {
		const { value, origin, line } = selected;
		const items: Item[] = [
			copyItem(
				label(messages.message("copySelection")),
				value,
				copy,
				selected.rich,
			),
		];
		let query: string | undefined;
		if (
			value.trim() &&
			!isTextField(origin) &&
			origin.closest("[data-transcript], [data-coding-view]")
		) {
			const quote = quoteAt(
				origin,
				value,
				!!origin.closest("pre, [data-vcs-diff], [data-terminal-screen]"),
			);
			if (quote)
				items.push({
					id: "quote-selection",
					label: label(messages.message("quoteSelection")),
					icon: ReplyIcon,
					pick: quote,
				});
			const words = value.trim().replace(/\s+/g, " ");
			if (words.length <= QUERY_MAX) query = words;
		}
		items.push(...commentItems(origin));
		return { kind: "selection", items, query, line };
	}
	if (
		isTextField(target) ||
		target.closest(
			"input, button[data-mention-copy], [data-composer], [data-terminal]",
		)
	)
		return { kind: "silent" };
	const link = target.closest('a[href], [role="link"]');
	if (link) {
		if (
			!(link instanceof HTMLAnchorElement) ||
			!link.hasAttribute("href") ||
			!["http:", "https:"].includes(link.protocol)
		)
			return { kind: "silent" };
		return { kind: "link", items: linkItems(link, label, copy) };
	}
	if (
		!target.closest(
			"[data-transcript], [data-markdown-documents-text], [data-files-markdown], [data-transcript-context], [data-transcript-steps]",
		)
	)
		return;
	if (target.closest('[data-step-code="cut"]')) return;
	const code = target.closest("pre");
	const body =
		code instanceof HTMLElement
			? { value: code.innerText, rich: undefined }
			: messageText(target);
	if (!body?.value.trim()) return;
	const { value, rich } = body;
	const items: Item[] = [
		copyItem(
			label(messages.message(code ? "copyCode" : "copyMessage")),
			value,
			copy,
			rich,
		),
	];
	const quote = quoteAt(target, value, !!code);
	if (quote)
		items.push({
			id: "quote-text",
			label: label(messages.message(code ? "quoteCode" : "quoteMessage")),
			icon: ReplyIcon,
			pick: quote,
		});
	return { kind: code ? "code" : "message", items };
}
