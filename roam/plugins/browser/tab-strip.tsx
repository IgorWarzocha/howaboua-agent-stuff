import { IconButton } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	AutoAwesomeIcon,
	CloseIcon,
	PublicIcon,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useRef } from "react";
import type { BrowserTab } from "./contract.ts";
import type { PaneControls } from "./browser-pane.tsx";
import styles from "./browser.module.css";
import { messages } from "./messages.ts";

export function TabStrip({
	tabs,
	agentTab,
	activeTab,
	control,
	run,
}: PaneControls & {
	tabs: readonly BrowserTab[];
	agentTab: string | undefined;
	activeTab: string | undefined;
}) {
	const { t } = useMessages(messages);
	const active = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		active.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [activeTab]);
	return (
		<div className={styles.strip}>
			<div className={styles.tabs}>
				{tabs.map((tab) => {
					const blank = tab.url === "about:blank";
					const title = blank
						? t("newTab")
						: tab.title || tab.url || t("newTab");
					return (
						<div
							className={styles.tabGroup}
							key={tab.id}
							data-active={tab.active}
							ref={tab.active ? active : null}
						>
							<button
								className={styles.tab}
								disabled={!control}
								title={blank ? title : tab.url}
								aria-current={tab.active}
								onClick={() =>
									control &&
									run(() =>
										control.selectTab({ tabId: tab.id }, BACKGROUND_CONTEXT),
									)
								}
								type="button"
							>
								{agentTab === tab.id ? (
									<span title={t("agentTab")}>
										<AutoAwesomeIcon />
									</span>
								) : (
									<PublicIcon />
								)}
								<span className={styles.tabTitle}>{title}</span>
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
			{control ? (
				<IconButton
					aria-label={t("newTab")}
					title={t("newTab")}
					onClick={() => run(() => control.newTab({}, BACKGROUND_CONTEXT))}
				>
					<AddIcon />
				</IconButton>
			) : null}
		</div>
	);
}
