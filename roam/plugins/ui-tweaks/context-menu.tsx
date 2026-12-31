import { IconButton } from "@earendil-works/elanor-react";
import {
	ArrowBackIcon,
	ChevronRightIcon,
	Menu,
	Popover,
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
import { ContextMenuActions } from "./contract.ts";
import { useMenuCopy } from "./copy-notice.tsx";
import { claimMenu, type Item, menuGroups, type Panel } from "./menu-items.ts";
import { MenuPanel } from "./menu-panel.tsx";
import { messages } from "./messages.ts";
import { textMenu } from "./text-actions.ts";
import styles from "./menu.module.css";

type Opening = {
	readonly target: Element;
	readonly focused: Element | null;
	readonly anchor: { getBoundingClientRect(): DOMRect };
	readonly groups: ReturnType<typeof menuGroups>;
	readonly panel?: { id: string; label: string; view: Panel };
};

function anchorAt(event: MouseEvent, target: Element, line?: DOMRect) {
	// Keep the selected line visible above the menu (below it near the bottom).
	if (line) {
		const x = event.button === 2 ? event.clientX : line.left;
		const point = new DOMRect(x, line.top, 0, line.height);
		return { getBoundingClientRect: () => point };
	}
	const point =
		event.clientX || event.clientY
			? new DOMRect(event.clientX, event.clientY)
			: target.getBoundingClientRect();
	return { getBoundingClientRect: () => point };
}

/** A non-modal Roam menu lets the next right click reach another pane. */
export function PageContextMenu() {
	const popup = usePopup();
	const { onOpenChange } = popup;
	const declared = useRegistry(Commands);
	const menu = useRegistry(CommandMenu);
	const actions = useRegistry(ContextMenuActions);
	const text = useMessageText();
	const { copy, notice } = useMenuCopy();
	const [opening, setOpening] = useState<Opening>();
	useEffect(() => {
		function open(event: MouseEvent) {
			const target = claimMenu(event);
			if (!target) return;
			const context = textMenu(target, event, text, copy);
			const groups = menuGroups(target, context, declared, actions, text, copy);
			if (!groups.length) return;
			const active = document.activeElement;
			setOpening({
				target,
				focused: active?.shadowRoot?.activeElement ?? active,
				anchor: anchorAt(
					event,
					target,
					context?.kind === "selection" ? context.line : undefined,
				),
				groups,
			});
			onOpenChange(true, { event });
		}
		// Canvas starts drawing or erasing on pointerdown, before contextmenu.
		function reserveCanvasMenu(event: PointerEvent) {
			if (
				event.button === 2 &&
				event.pointerType !== "touch" &&
				event.target instanceof Element &&
				event.target.closest("[data-canvas-surface]")
			)
				event.stopPropagation();
		}
		document.addEventListener("pointerdown", reserveCanvasMenu, true);
		document.addEventListener("contextmenu", open);
		return () => {
			document.removeEventListener("pointerdown", reserveCanvasMenu, true);
			document.removeEventListener("contextmenu", open);
		};
	}, [actions, declared, onOpenChange, text, copy]);

	if (!opening) return notice;
	const { anchor, focused, groups, target, panel } = opening;
	// Roam's pane and scroller are focusable but not tabbable. Base UI's
	// default return would pick their first button instead.
	function restoreFocus() {
		if (focused instanceof HTMLElement && focused.isConnected)
			focused.focus({ preventScroll: true });
	}
	const root = {
		popup,
		onOpenChangeComplete(open: boolean) {
			if (!open) setOpening(undefined);
		},
	};
	const position = { anchor, align: "start" as const, sideOffset: 2 };
	function pickItem({ id, label, pick }: Item) {
		if (!target.isConnected) return onOpenChange(false);
		if (typeof pick !== "function") {
			setOpening({
				target,
				focused,
				anchor,
				groups,
				panel: { id, label, view: pick },
			});
			return;
		}
		// Let the item finish taking focus before Quote moves it to the composer.
		queueMicrotask(() => {
			if (!target.isConnected) return;
			restoreFocus();
			runCommand(id, pick, menu);
		});
	}
	if (panel)
		return (
			<PanelPopup
				{...root}
				position={position}
				label={panel.label}
				back={() => setOpening({ target, focused, anchor, groups })}
			>
				<MenuPanel
					view={panel.view}
					submit={(run) => {
						onOpenChange(false);
						if (!target.isConnected) return;
						restoreFocus();
						runCommand(panel.id, run, menu);
					}}
				/>
			</PanelPopup>
		);
	return (
		<ActionMenu
			{...root}
			position={position}
			groups={groups}
			pick={pickItem}
			restoreFocus={restoreFocus}
		/>
	);
}

type PopupProps = {
	popup: ReturnType<typeof usePopup>;
	onOpenChangeComplete: (open: boolean) => void;
	position: { anchor: Opening["anchor"]; align: "start"; sideOffset: number };
};

function PanelPopup({
	position,
	label,
	back,
	children,
	...root
}: PopupProps & {
	label: string;
	back: () => void;
	children: React.ReactNode;
}) {
	const { t } = useMessages(messages);
	return (
		<Popover.Root {...root}>
			<Popover.Portal>
				<Popover.Positioner {...position}>
					<Popover.Popup
						className={styles["panel"]}
						data-ui-tweaks-panel=""
						aria-label={label}
						finalFocus={false}
						onClick={(event) => {
							// Roam's link listener resolves the host's base and handles modified clicks.
							if (
								event.target instanceof Element &&
								event.target.closest("a[href]")
							)
								root.popup.onOpenChange(false);
						}}
						onKeyDownCapture={(event) => {
							if (event.key !== "Escape" || event.nativeEvent.isComposing)
								return;
							event.preventDefault();
							event.stopPropagation();
							back();
						}}
					>
						<div className={styles["heading"]}>
							<IconButton
								aria-label={t("back")}
								title={t("back")}
								density="compact"
								hierarchy="tertiary"
								onClick={back}
							>
								<ArrowBackIcon />
							</IconButton>
							<Popover.Title>{label}</Popover.Title>
						</div>
						{children}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

function ActionMenu({
	position,
	groups,
	pick,
	restoreFocus,
	...root
}: PopupProps & {
	groups: Opening["groups"];
	pick: (item: Item) => void;
	restoreFocus: () => void;
}) {
	const { t } = useMessages(messages);
	return (
		<Menu.Root modal={false} {...root}>
			<Menu.Portal>
				<Menu.Positioner {...position}>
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
								{group.map((item) => {
									const { id, label, icon: Icon } = item;
									if ("href" in item)
										return (
											<Menu.LinkItem
												key={id}
												icon={Icon && <Icon />}
												href={item.href}
												target="_blank"
												rel="noopener noreferrer"
												closeOnClick
											>
												{label}
											</Menu.LinkItem>
										);
									const opens = typeof item.pick !== "function";
									return (
										<Menu.Item
											key={id}
											icon={Icon && <Icon />}
											endAdornment={opens && <ChevronRightIcon />}
											closeOnClick={!opens}
											aria-haspopup={opens ? "dialog" : undefined}
											onKeyDown={(event) => {
												if (opens && event.key === "ArrowRight") {
													event.preventDefault();
													pick(item);
												}
											}}
											onClick={() => pick(item)}
										>
											{label}
										</Menu.Item>
									);
								})}
							</Fragment>
						))}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}
