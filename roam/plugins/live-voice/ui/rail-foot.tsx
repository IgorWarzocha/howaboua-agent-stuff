import { Sidebar } from "@earendil-works/elanor-react";
import {
	DockToRightIcon,
	homePath,
	InboxIcon,
	LayersIcon,
	PiMark,
	SettingsIcon,
	useLinkHref,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { RailFootModel } from "@earendil-works/pi-roam/v1/web/coding";
import { CallControls } from "./call.tsx";
import { VoiceButton } from "./icons.tsx";
import { messages } from "./commands.ts";
import styles from "./controls.module.css";

const next = { none: "content", content: "all", all: "none" } as const;
// RailFootView supplies the model, not a built-in child. Keep all native
// navigation actions in the same order, including in the compact rail.
export function VoiceRailFoot({ model }: { model: RailFootModel }) {
	const { t } = useMessages(messages);
	const href = useLinkHref();
	const { frame, settings, inbox, things } = model;
	const compact = frame.kind === "sidebar" && frame.collapsed;
	const home = (
		<a
			className={styles["home"]}
			href={href(homePath([]))}
			aria-label={t("home")}
			title={t("home")}
		>
			<PiMark size={20} />
		</a>
	);
	const collapse = frame.kind === "sidebar" && (
		<Sidebar.Trigger
			aria-expanded={!compact}
			aria-pressed={undefined}
			aria-label={t(compact ? "expand" : "collapse")}
		>
			<DockToRightIcon aria-hidden="true" />
		</Sidebar.Trigger>
	);
	const inboxButton = inbox && (
		<VoiceButton
			density="compact"
			label={inbox.label}
			aria-current={inbox.pressed ? "page" : undefined}
			aria-pressed={inbox.pressed}
			onClick={inbox.toggle}
		>
			<InboxIcon />
			{inbox.waiting && <span className={styles["badge"]} />}
		</VoiceButton>
	);
	const gear = settings && (
		<VoiceButton
			density="compact"
			label={t("settings")}
			aria-pressed={settings.pressed}
			onClick={settings.toggle}
		>
			<SettingsIcon />
		</VoiceButton>
	);
	return (
		<div className={styles["foot"]} data-compact={compact}>
			<div className={styles["navigation"]}>
				{!compact && home}
				{compact && inboxButton}
				{compact && gear}
				{collapse}
				<CallControls />
				{compact && home}
				{!compact && (
					<>
						<span className={styles["space"]} />
						{inboxButton}
						<VoiceButton
							density="compact"
							label={t(next[things.shown])}
							onClick={() => things.show(next[things.shown])}
							aria-pressed={things.shown !== "none"}
						>
							<LayersIcon />
						</VoiceButton>
						{gear}
					</>
				)}
			</div>
		</div>
	);
}
