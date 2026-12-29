import type { MessageData } from "@earendil-works/pi-roam/v1";
import {
	ChatBubbleIcon,
	CheckIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	DescriptionIcon,
	DownloadIcon,
	EditIcon,
	FolderIcon,
	HistoryIcon,
	ImageIcon,
	LayersIcon,
	RefreshIcon,
	ViewAgendaIcon,
	ViewColumn2Icon,
} from "@earendil-works/pi-roam/v1/web";
import type { Item } from "./menu-items.ts";
import { messages } from "./messages.ts";

type Labels = (message: MessageData) => string;
type Copy = (value: string) => Promise<void>;

// Keep the host in charge of access, state and undo. Pin the control to
// this opening: a replacement in another tab must never receive the click.
function control(
	button: HTMLElement | null,
	id: string,
	icon: Item["icon"],
	label = button?.ariaLabel || button?.innerText.trim(),
): Item[] {
	if (!button || !label || button.matches(":disabled, [aria-disabled=true]"))
		return [];
	return [
		{
			id,
			label,
			icon,
			pick: () => {
				if (
					button.isConnected &&
					!button.matches(":disabled, [aria-disabled=true]")
				)
					button.click();
			},
		},
	];
}

export function commentItems(origin: Element) {
	const reader = origin
		.closest("[data-markdown-documents-text]")
		?.closest("[data-markdown-documents-view]");
	return control(
		reader?.querySelector("[data-markdown-documents-comment]") ?? null,
		"comment",
		ChatBubbleIcon,
	);
}

function selectAll(body: Element | null, text: Labels): Item[] {
	if (!body?.textContent) return [];
	return [
		{
			id: "select-all",
			label: text(messages.message("selectAll")),
			icon: DescriptionIcon,
			pick: () => {
				if (body.isConnected) window.getSelection()?.selectAllChildren(body);
			},
		},
	];
}

function copyPath(path: string | null, text: Labels, copy: Copy): Item[] {
	return path
		? [
				{
					id: "copy-path",
					label: text(messages.message("copyPath")),
					icon: LayersIcon,
					pick: () => copy(path),
				},
			]
		: [];
}

function fileItems(
	target: Element,
	files: Element,
	text: Labels,
	copy: Copy,
): Item[] {
	const row = target.closest<HTMLElement>("[data-files-entry][role=treeitem]");
	if (row) {
		const folder = row.hasAttribute("data-folder");
		const action = folder
			? row.ariaExpanded === "true"
				? "collapseFolder"
				: "expandFolder"
			: "openFile";
		return [
			...control(
				row,
				"open-entry",
				folder ? FolderIcon : DescriptionIcon,
				text(messages.message(action)),
			),
			...copyPath(row.getAttribute("data-id"), text, copy),
		];
	}
	const file = target.closest("[data-files-file]");
	return [
		...control(
			target.closest("[data-files-picture-open]"),
			"open-image",
			ImageIcon,
			text(messages.message("openImage")),
		),
		...selectAll(
			target.closest("[data-files-text], [data-files-markdown]"),
			text,
		),
		...copyPath(
			file?.getAttribute("data-files-file") ??
				files.getAttribute("data-files-path"),
			text,
			copy,
		),
		...control(
			file?.querySelector("[data-files-download]") ?? null,
			"download",
			DownloadIcon,
			text(messages.message("download")),
		),
	];
}

function changeItems(
	target: Element,
	pane: Element,
	text: Labels,
	copy: Copy,
): Item[] {
	const file = target.closest("[data-vcs-file]");
	const row = target.closest("[data-change]");
	const line =
		target.closest<HTMLElement>("[data-vcs-line]") ??
		row?.querySelector<HTMLElement>('[data-vcs-line^="new:"]') ??
		row?.querySelector<HTMLElement>("[data-vcs-line]");
	const path =
		file?.getAttribute("data-vcs-file") ??
		target.closest("[data-vcs-tree-file]")?.getAttribute("data-vcs-tree-file");
	return [
		...control(line ?? null, "comment-line", ChatBubbleIcon),
		...control(
			file?.querySelector("[data-vcs-open-file]") ?? null,
			"open-file",
			DescriptionIcon,
			text(messages.message("openFile")),
		),
		...copyPath(path ?? null, text, copy),
		...control(
			pane.querySelector('[data-vcs-layout="split"][aria-pressed="false"]'),
			"split",
			ViewColumn2Icon,
			text(messages.message("splitDiff")),
		),
		...control(
			pane.querySelector('[data-vcs-layout="unified"][aria-pressed="false"]'),
			"unified",
			ViewAgendaIcon,
			text(messages.message("unifiedDiff")),
		),
		...control(
			pane.querySelector("[data-vcs-refresh]"),
			"refresh",
			RefreshIcon,
		),
	];
}

export function paneItems(target: Element, text: Labels, copy: Copy): Item[] {
	const changes = target.closest("[data-vcs-pane]");
	if (changes) return changeItems(target, changes, text, copy);
	const files = target.closest("[data-files-path], [data-files-file]");
	if (files) return fileItems(target, files, text, copy);
	const reader = target.closest("[data-markdown-documents-view]");
	if (reader) {
		return [
			...control(
				reader.querySelector("[data-markdown-documents-edit]"),
				"edit",
				EditIcon,
			),
			...selectAll(
				reader.querySelector("[data-markdown-documents-text]"),
				text,
			),
		];
	}
	const editor = target.closest("[data-markdown-documents-editing]");
	if (editor)
		return control(
			editor.querySelector("[data-markdown-documents-done]"),
			"done",
			CheckIcon,
		);

	const widget = target.closest("[data-html-widgets-view]");
	if (widget)
		return [
			...control(
				widget.querySelector("[data-html-widgets-older]"),
				"older",
				ChevronLeftIcon,
			),
			...control(
				widget.querySelector("[data-html-widgets-newer]"),
				"newer",
				ChevronRightIcon,
			),
			...control(
				widget.querySelector("[data-html-widgets-newest]"),
				"newest",
				HistoryIcon,
			),
		];
	return [];
}
