import { IconButton } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	Menu,
	ComputerIcon,
	PersonIcon,
	AutoAwesomeIcon,
	CloseIcon,
	PublicIcon,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useRef } from "react";

import type { PaneControls, SessionTab } from "./browser-pane.tsx";
import styles from "./browser.module.css";
import { messages } from "../messages.ts";

type Device = { machine: string; name: string; open: () => void };
export function TabStrip({
	tabs,
	activeTab,
	select,
	devices,
	run,
}: {
	tabs: SessionTab[];
	activeTab: string | undefined;
	select: (key: string) => void;
	devices: Device[];
	run: PaneControls["run"];
}) {
	const { t } = useMessages(messages);
	const active = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		active.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [activeTab]);
	const first = devices[0];
	return (
		<div className={styles["strip"]}>
			<div className={styles["tabs"]}>
				{tabs.map(({ tab, key, name, control }) => {
					const title =
						tab.url === "about:blank"
							? t("newTab")
							: tab.title || tab.url || t("newTab");
					const request =
						tab.request === "input"
							? t("needsInput")
							: tab.request === "control"
								? t("needsControl")
								: undefined;
					const selected = activeTab === key;
					return (
						<div
							className={styles["tabGroup"]}
							key={key}
							data-active={selected}
							ref={selected ? active : null}
						>
							<button
								type="button"
								className={styles["tab"]}
								title={request ?? tab.url}
								aria-current={selected}
								onClick={() => select(key)}
							>
								{request ? (
									<span
										className={styles["request"]}
										title={request}
										aria-label={request}
									>
										!
									</span>
								) : tab.control !== "agent" ? (
									<PersonIcon />
								) : tab.browsing ? (
									<AutoAwesomeIcon />
								) : (
									<PublicIcon />
								)}
								<span className={styles["tabLabel"]}>
									<span>{title}</span>
									<small>{name}</small>
								</span>
							</button>
							{control ? (
								<IconButton
									aria-label={t("closeTab")}
									title={t("closeTab")}
									onClick={() =>
										run(() =>
											control.closeTab({ tabId: tab.id }, BACKGROUND_CONTEXT),
										)
									}
								>
									<CloseIcon />
								</IconButton>
							) : null}
						</div>
					);
				})}
			</div>
			{devices.length > 1 ? (
				<Menu.Root>
					<Menu.Trigger
						render={
							<IconButton title={t("newTabOn")} aria-label={t("newTabOn")} />
						}
					>
						<AddIcon />
					</Menu.Trigger>
					<Menu.Portal>
						<Menu.Positioner sideOffset={4}>
							<Menu.Popup>
								<Menu.Group>
									<Menu.GroupLabel>{t("newTabOn")}</Menu.GroupLabel>
									{devices.map((device) => (
										<Menu.Item
											key={device.machine}
											icon={<ComputerIcon />}
											onClick={device.open}
										>
											{device.name}
										</Menu.Item>
									))}
								</Menu.Group>
							</Menu.Popup>
						</Menu.Positioner>
					</Menu.Portal>
				</Menu.Root>
			) : first ? (
				<IconButton
					aria-label={t("newTab")}
					title={t("newTab")}
					onClick={first.open}
				>
					<AddIcon />
				</IconButton>
			) : null}
		</div>
	);
}
