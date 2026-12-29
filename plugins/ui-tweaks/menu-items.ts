import type { MessageData } from "@earendil-works/pi-roam/v1";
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
	isTextField,
} from "@earendil-works/pi-roam/v1/web/kit";
import type { ComponentType } from "react";
import type { ContextMenuAction } from "./contract.ts";

type Item = {
	readonly id: string;
	readonly label: string;
	readonly icon: ComponentType | undefined;
	readonly run: () => CommandResult;
};

// Native menus (rail, tabs, Send) get the event first. Keep browser actions on
// selections, controls, links, media and editable content, including long press.
export function menuTarget(event: MouseEvent): Element | undefined {
	const target = event.target;
	if (
		event.defaultPrevented ||
		(event.shiftKey && event.button === 2) ||
		(event instanceof PointerEvent && event.pointerType === "touch") ||
		!(target instanceof Element) ||
		!target.isConnected ||
		isTextField(target) ||
		window.getSelection()?.isCollapsed === false ||
		target.closest(
			'a[href],button,input,img,video,audio,canvas,iframe,[role="link"],[role="button"],[role="menu"],[role="dialog"],[data-composer],[data-terminal],[data-pane-tabs],[data-coding-row]',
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
				run: () => {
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

export function menuGroups(
	target: Element,
	declared: DeclaredCommands | undefined,
	actions: readonly ContextMenuAction[] | undefined,
	text: (message: MessageData) => string,
): Item[][] {
	const handlers = new Map(
		commandsAt(target).map(({ command, handler }) => [command, handler]),
	);
	function commands(ids: readonly string[]): Item[] {
		return ids.flatMap((id) => {
			const command = declared?.get(id)?.value;
			const handler = handlers.get(id);
			if (!command || command.args || !handler) return [];
			const icon =
				command.icon ??
				(id === "pi.layout.zoom" ? OpenInFullIcon : ViewAgendaIcon);
			return [
				{
					id,
					label: text(command.title),
					icon,
					run: () => handler.run(undefined),
				},
			];
		});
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
			run: () => action.run(target),
		}));
	return [
		replyItems(target),
		extra,
		transcript ? commands(CHAT) : [],
		// Copy link and Share refer to the whole session, never one message.
		message ? commands(MODEL) : commands(PLACE),
		// Layout commands operate on the focused group. A right click doesn't focus it.
		!message && pane?.hasAttribute("data-focused") ? commands(PANE) : [],
	].filter((group) => group.length > 0);
}
