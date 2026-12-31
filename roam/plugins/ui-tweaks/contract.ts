import { type MessageData, plugin } from "@earendil-works/pi-roam/v1";
import type { CommandResult } from "@earendil-works/pi-roam/v1/web";
import type { ComponentType } from "react";

export const tweaks = plugin("howaboua.ui-tweaks");

/** Web only. Match synchronously, then act on the same element, not the menu's focus. */
export type ContextMenuAction = {
	readonly id: string;
	readonly order: number;
	readonly title: MessageData;
	readonly icon?: ComponentType;
	readonly appliesTo: (target: Element) => boolean;
	readonly run: (target: Element) => CommandResult;
};

export const ContextMenuActions = tweaks.registry<
	readonly ContextMenuAction[],
	readonly ContextMenuAction[]
>("context-menu-actions", { version: 1 });
