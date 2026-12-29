import {
	Menu,
	useMessages,
	useMessageText,
	usePopup,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import {
	CommandMenu,
	Commands,
	runCommand,
} from "@earendil-works/pi-roam/v1/web/kit";
import { Fragment, useEffect, useState } from "react";
import { ContextMenuActions, tweaks } from "./contract.ts";
import { menuGroups, menuTarget } from "./menu-items.ts";

export const menuMessages = tweaks.messages(
	{ en: { actions: "Actions" } },
	"menu",
);

type Opening = {
	readonly target: Element;
	readonly focused: Element | null;
	readonly anchor: { getBoundingClientRect(): DOMRect };
	readonly groups: ReturnType<typeof menuGroups>;
};

function anchorAt(event: MouseEvent, target: Element) {
	const point =
		event.clientX || event.clientY
			? new DOMRect(event.clientX, event.clientY)
			: target.getBoundingClientRect();
	return { getBoundingClientRect: () => point };
}

/** A non-modal Roam menu lets the next right click reach another pane. */
export function PageContextMenu() {
	const { t } = useMessages(menuMessages);
	const popup = usePopup();
	const { onOpenChange } = popup;
	const declared = useRegistry(Commands);
	const menu = useRegistry(CommandMenu);
	const actions = useRegistry(ContextMenuActions);
	const text = useMessageText();
	const [opening, setOpening] = useState<Opening>();
	useEffect(() => {
		function open(event: MouseEvent) {
			const target = menuTarget(event);
			if (!target || !menu) return;
			const groups = menuGroups(target, declared, actions, text);
			if (!groups.length) return;
			event.preventDefault();
			setOpening({
				target,
				focused: document.activeElement,
				anchor: anchorAt(event, target),
				groups,
			});
			onOpenChange(true, { event });
		}
		document.addEventListener("contextmenu", open);
		return () => document.removeEventListener("contextmenu", open);
	}, [actions, declared, menu, onOpenChange, text]);

	if (!opening) return null;
	const { anchor, focused, groups, target } = opening;
	// Roam's pane and scroller are focusable but not tabbable. Base UI's
	// default return would pick their first button instead.
	function restoreFocus() {
		if (focused instanceof HTMLElement && focused.isConnected)
			focused.focus({ preventScroll: true });
	}
	return (
		<Menu.Root
			modal={false}
			popup={popup}
			onOpenChangeComplete={(open) => {
				if (!open) setOpening(undefined);
			}}
		>
			<Menu.Portal>
				<Menu.Positioner anchor={anchor} align="start" sideOffset={2}>
					<Menu.Popup
						data-ui-tweaks-menu=""
						aria-label={t("actions")}
						finalFocus={false}
						onKeyDown={(event) => {
							if (event.key === "Escape") restoreFocus();
						}}
					>
						{groups.map((group, index) => (
							<Fragment key={group[0]?.id}>
								{index > 0 && <Menu.Separator />}
								{group.map(({ id, label, icon: Icon, run }) => (
									<Menu.Item
										key={id}
										icon={Icon && <Icon />}
										onClick={() => {
											// Let the item finish taking focus before Quote moves it to the composer.
											queueMicrotask(() => {
												if (!target.isConnected) return;
												restoreFocus();
												runCommand(id, run, menu);
											});
										}}
									>
										{label}
									</Menu.Item>
								))}
							</Fragment>
						))}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}
