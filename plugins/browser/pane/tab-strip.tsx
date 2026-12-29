import { IconButton } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	Menu,
	PersonIcon,
	AutoAwesomeIcon,
	CloseIcon,
	PublicIcon,
	VisibilityOffIcon,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useRef } from "react";

import type { PaneControls, SessionTab } from "./browser-pane.tsx";
import type { Profile } from "../contract.ts";
import styles from "./browser.module.css";
import { messages } from "../messages.ts";

type Device = {
	machine: string;
	name: string;
	open: (profile: Profile) => void;
};
const PROFILES = [
	{ profile: "agent", label: "agentBrowser", Icon: AutoAwesomeIcon },
	{ profile: "private", label: "privateBrowser", Icon: VisibilityOffIcon },
	{ profile: "user", label: "userBrowser", Icon: PersonIcon },
] as const;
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
	return (
		<div className={styles["strip"]}>
			<div className={styles["tabs"]}>
				{tabs.map(({ tab, key, name, control }) => {
					const title =
						tab.url === "about:blank"
							? t("newTab")
							: tab.title || tab.url || t("newTab");
					const where = t(
						PROFILES.find(({ profile }) => profile === tab.profile)?.label ??
							"agentBrowser",
					);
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
								) : tab.agents.length ? (
									<span
										className={styles["present"]}
										aria-label={t("agentHere")}
									/>
								) : (
									<PublicIcon />
								)}
								<span className={styles["tabLabel"]}>
									<span>{title}</span>
									<small>
										{devices.length > 1 ? where + " · " + name : where}
									</small>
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
			{devices.length ? (
				<Menu.Root>
					<Menu.Trigger
						render={<IconButton title={t("newTab")} aria-label={t("newTab")} />}
					>
						<AddIcon />
					</Menu.Trigger>
					<Menu.Portal>
						<Menu.Positioner sideOffset={4}>
							<Menu.Popup>
								{devices.map((device) => (
									<Menu.Group key={device.machine}>
										<Menu.GroupLabel>
											{devices.length > 1 ? device.name : t("newTabIn")}
										</Menu.GroupLabel>
										{PROFILES.map(({ profile, label, Icon }) => (
											<Menu.Item
												key={profile}
												icon={<Icon />}
												onClick={() => device.open(profile)}
											>
												{t(label)}
											</Menu.Item>
										))}
									</Menu.Group>
								))}
							</Menu.Popup>
						</Menu.Positioner>
					</Menu.Portal>
				</Menu.Root>
			) : null}
		</div>
	);
}
