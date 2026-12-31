import {
	checkValue,
	type MessageData,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	type CommandResult,
	HistoryIcon,
	LayersIcon,
	OpenInFullIcon,
	RedoIcon,
	ReplyIcon,
	UndoIcon,
	ViewAgendaIcon,
} from "@earendil-works/pi-roam/v1/web";
import {
	commandsAt,
	type DeclaredCommands,
	type Handler,
} from "@earendil-works/pi-roam/v1/web/kit";
import type { ComponentType } from "react";
import type { ContextMenuAction } from "./contract.ts";
import {
	type Conversation,
	sessionAt,
	conversationAt,
} from "./conversation.ts";
import { messages } from "./messages.ts";
import { paneItems } from "./pane-actions.ts";

export type Panel =
	| { kind: "search"; query: string }
	| { kind: "detail" }
	| { kind: "rename"; workspace: WorkspaceId }
	| { kind: "model" | "thinking" | "compact"; at: Conversation };

export type Item = {
	readonly id: string;
	readonly label: string;
	readonly icon: ComponentType | undefined;
	readonly pick: Panel | (() => CommandResult);
};
export type Entry = Item | (Omit<Item, "pick"> & { readonly href: string });
export type TextMenu =
	| {
			kind: "selection";
			items: Item[];
			query: string | undefined;
			line: DOMRect | undefined;
	  }
	| { kind: "message" | "code" | "link"; items: Entry[] }
	| { kind: "silent" };

// Native menus (rail, tabs, Send) get the event first. An ordinary unclaimed
// right click is silent, even over a control where we offer no actions.
export function claimMenu(event: MouseEvent): Element | undefined {
	if (
		event.defaultPrevented ||
		(event.shiftKey && event.button === 2) ||
		(event instanceof PointerEvent && event.pointerType === "touch")
	)
		return;
	event.preventDefault();
	const target = event.target;
	if (
		!(target instanceof Element) ||
		!target.isConnected ||
		target.closest(
			'canvas,iframe,[role="menu"],[role="dialog"],[data-terminal-input],[data-pane-tabs],[data-coding-row]',
		)
	)
		return;
	const control = target.closest('button, [role="button"], img, video, audio');
	if (
		control &&
		!control.matches(
			"[data-mention-copy], [data-vcs-open-file], [data-vcs-line], [data-vcs-tree-file], [data-files-picture-open], [data-files-image], [data-files-audio], [data-files-video]",
		)
	)
		return;
	return target;
}

// AnswerFoot is a single-owner slot. Use the built-in controls when present
// rather than replacing it or reconstructing the original Markdown from HTML.
function replyItems(
	target: Element,
	text: (message: MessageData) => string,
): Item[] {
	const foot = target
		.closest('[data-transcript-answer="final"]')
		?.querySelector("[data-transcript-answer-foot]");
	if (!foot) return [];
	const items: Item[] = [];
	for (const [id, selector, icon] of [
		["copy", "button[data-copy-state]", LayersIcon],
		["quote", "button[data-transcript-quote]", ReplyIcon],
	] as const) {
		const button = foot.querySelector<HTMLButtonElement>(selector);
		const label = button?.ariaLabel;
		if (button && label && !button.disabled) {
			items.push({
				id,
				label:
					id === "quote" ? text(messages.message("quoteWholeReply")) : label,
				icon,
				pick: () => {
					if (button.isConnected) button.click();
				},
			});
		}
	}
	return items;
}

const CHAT = [
	"pi.search.messages",
	"pi.transcript.detail",
	"pi.transcript.compact",
];
const MODEL = ["pi.providers.change-model", "pi.providers.thinking-level"];
const TARGET = ["pi.things.copy-link", "pi.things.share"];
const CANVAS = new Map<string, ComponentType>([
	["pi.canvas.undo", UndoIcon],
	["pi.canvas.redo", RedoIcon],
	["pi.canvas.fit", OpenInFullIcon],
	["pi.canvas.zoom-reset", HistoryIcon],
]);
const PLACE = [
	...TARGET,
	"pi.coding.pin-session",
	"pi.coding.unpin-session",
	"pi.sessions.rename",
	"pi.sessions.move",
	"pi.coding.rename-project",
];
const PANE = [
	"pi.layout.split-right",
	"pi.layout.split-down",
	"pi.layout.zoom",
	"pi.layout.close",
];

function pickFor(
	id: string,
	target: Element,
	handler: Handler,
	query: string,
): Item["pick"] | undefined {
	switch (id) {
		case "pi.search.messages":
			return { kind: "search", query };
		case "pi.transcript.detail":
			return { kind: "detail" };
		case "pi.sessions.rename":
		case "pi.coding.rename-project": {
			const workspace =
				id === "pi.sessions.rename"
					? sessionAt(target)
					: target
							.closest("[data-coding-project]")
							?.getAttribute("data-coding-project");
			if (!workspace || checkValue(WorkspaceId, workspace)) return;
			return { kind: "rename", workspace: workspace as WorkspaceId };
		}
		case "pi.providers.change-model":
		case "pi.providers.thinking-level":
		case "pi.transcript.compact": {
			const at = conversationAt(target);
			if (!at) return;
			const kind =
				id === "pi.transcript.compact"
					? "compact"
					: id === "pi.providers.change-model"
						? "model"
						: "thinking";
			return { kind, at };
		}
		default:
			return () => handler.run(undefined);
	}
}

export function menuGroups(
	target: Element,
	context: TextMenu | undefined,
	declared: DeclaredCommands | undefined,
	actions: readonly ContextMenuAction[] | undefined,
	text: (message: MessageData) => string,
	copy: (value: string) => Promise<void>,
): Entry[][] {
	if (context?.kind === "silent") return [];
	if (context?.kind === "code" || context?.kind === "link")
		return [context.items];
	const query = context?.kind === "selection" ? context.query : undefined;
	const handlers = new Map(
		commandsAt(target).map(({ command, handler }) => [command, handler]),
	);
	function commands(ids: readonly string[]): Item[] {
		return ids.flatMap((id) => {
			const command = declared?.get(id)?.value;
			const handler = handlers.get(id);
			if (!command || command.args || !handler) return [];
			const pick = pickFor(id, target, handler, query ?? "");
			if (!pick) return [];
			const icon =
				command.icon ??
				CANVAS.get(id) ??
				(id === "pi.layout.zoom" ? OpenInFullIcon : ViewAgendaIcon);
			return [
				{
					id,
					label: text(command.title).replace(/…$/, ""),
					icon,
					pick,
				},
			];
		});
	}

	if (context?.kind === "selection") {
		const search = query ? commands(["pi.search.messages"]) : [];
		return search.length ? [context.items, search] : [context.items];
	}
	const transcript = target.closest("[data-transcript]");
	const message = target.closest(
		"[data-transcript-answer], [data-transcript-user]",
	);
	const side = target.closest("[data-coding-view]");
	const focused = target
		.closest("[data-pane-group]")
		?.hasAttribute("data-focused");
	const extra = (actions ?? [])
		.filter((action) => action.appliesTo(target))
		.map((action) => ({
			id: action.id,
			label: text(action.title),
			icon: action.icon,
			pick: () => action.run(target),
		}));
	// Hosted Things register their own Copy link and Share. Commands inherited
	// from outside a side view refer to the session instead.
	if (
		!transcript &&
		(side ||
			target.closest(
				"[data-markdown-documents-view], [data-markdown-documents-editing], [data-canvas], [data-html-widgets-view]",
			))
	) {
		const outer = side ? commandsAt(side) : [];
		const own = TARGET.filter(
			(id) => !outer.some(({ handler }) => handler === handlers.get(id)),
		);
		return [
			target.closest("[data-canvas]")
				? commands([...CANVAS.keys()])
				: paneItems(target, text, copy),
			extra,
			commands(own),
			focused ? commands(PANE) : [],
		].filter((group) => group.length > 0);
	}
	return [
		context?.items ?? replyItems(target, text),
		extra,
		transcript ? commands(CHAT) : [],
		// Copy link and Share refer to the whole session, never one message.
		message ? commands(MODEL) : side ? [] : commands(PLACE),
		// Layout commands operate on the focused group. A right click doesn't focus it.
		!message && focused ? commands(PANE) : [],
	].filter((group) => group.length > 0);
}
