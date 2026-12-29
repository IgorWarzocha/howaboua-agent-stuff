import {
	checkValue,
	type MessageData,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	type CommandResult,
	LayersIcon,
	OpenInFullIcon,
	ReplyIcon,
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
			'button:not([data-mention-copy]),img,video,audio,canvas,iframe,[role="button"],[role="menu"],[role="dialog"],[data-terminal],[data-pane-tabs],[data-coding-row]',
		)
	)
		return;
	return target;
}

// AnswerFoot is a single-owner slot. Use the built-in controls when present
// rather than replacing it or reconstructing the original Markdown from HTML.
function replyItems(target: Element): Item[] {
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
				label,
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
const PLACE = [
	"pi.things.copy-link",
	"pi.things.share",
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
	const pane = target.closest("[data-pane-group]");
	const extra = (actions ?? [])
		.filter((action) => action.appliesTo(target))
		.map((action) => ({
			id: action.id,
			label: text(action.title),
			icon: action.icon,
			pick: () => action.run(target),
		}));
	return [
		context?.items ?? replyItems(target),
		extra,
		transcript ? commands(CHAT) : [],
		// Copy link and Share refer to the whole session, never one message.
		message ? commands(MODEL) : commands(PLACE),
		// Layout commands operate on the focused group. A right click doesn't focus it.
		!message && pane?.hasAttribute("data-focused") ? commands(PANE) : [],
	].filter((group) => group.length > 0);
}
