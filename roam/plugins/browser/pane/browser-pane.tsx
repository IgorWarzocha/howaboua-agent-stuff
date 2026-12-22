import { Button } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import {
	type Access,
	ErrorLine,
	useHeldEach,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { TabStrip } from "./tab-strip.tsx";
import { Toolbar } from "./browser-toolbar.tsx";
import styles from "./browser.module.css";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { BrowserSession, type BrowserTab } from "../contract.ts";
import type { BrowserSpot } from "../contract.web.ts";
import { Viewport } from "./viewport.tsx";
import { messages } from "../messages.ts";

// One pane per session in this document. Phone/desktop layout swaps remount it;
// a different window needs a separate viewport and control lease.
const view = crypto.getRandomValues(new Uint32Array(4)).join("-");
export type PaneControls = {
	control: Access<typeof BrowserSession, "control"> | undefined;
	run: (action: () => Promise<unknown>) => void;
};

type Session = SidePartProps<BrowserSpot>["session"];
export type SessionTab = {
	key: string;
	tab: BrowserTab;
	machine: MachineId;
	name: string;
	control: PaneControls["control"];
};
const tabKey = (machine: MachineId, id: string) =>
	JSON.stringify([machine, id]);

export function BrowserPaneView({ session }: SidePartProps<BrowserSpot>) {
	const { t } = useMessages(messages);
	const list = useMachines(session);
	const choices =
		list.kind === "ready"
			? list.rows.filter((row) => row.access !== "none" && row.agentsWork)
			: [];
	const holds = useHeldEach(
		BrowserSession,
		choices.map(({ machine }) => ({ session, machine, view })),
		["tabs"],
	);
	const [selected, select] = useState<string>();
	const [failed, setFailed] = useState(false);
	const run: PaneControls["run"] = (action) => {
		setFailed(false);
		void action().catch(() => setFailed(true));
	};
	const tabs: SessionTab[] = [];
	const devices = choices.flatMap(({ machine, name }, i) => {
		const hold = holds[i];
		if (hold?.kind !== "ready") return [];
		const control = hold.held.can.control;
		for (const tab of hold.held.data.tabs)
			tabs.push({
				key: tabKey(machine, tab.id),
				machine,
				name,
				tab,
				control: tab.control === "occupied" ? undefined : control,
			});
		if (!control) return [];
		return [
			{
				machine,
				name,
				open: () =>
					run(async () => {
						const id = await control.newTab({}, BACKGROUND_CONTEXT);
						select(tabKey(machine, id));
					}),
			},
		];
	});
	tabs.sort((a, b) => a.tab.order - b.tab.order);
	const active = tabs.find((row) => row.key === selected) ?? tabs[0];
	const loading =
		list.kind === "loading" || holds.some((h) => h.kind === "loading");
	return (
		<div className={styles["pane"]} data-main-foot="">
			<TabStrip
				tabs={tabs}
				activeTab={active?.key}
				select={select}
				devices={devices}
				run={run}
			/>
			{active ? (
				<TabView key={active.key} session={session} active={active} run={run} />
			) : (
				<div className={styles["empty"]}>
					{list.kind === "failed"
						? t("devicesFailed")
						: loading
							? t("connecting")
							: !choices.length
								? t("unavailable")
								: holds.every((h) => h.kind !== "ready")
									? t("browserFailed")
									: devices.length
										? t("openTab")
										: t("noTabs")}
				</div>
			)}
			{failed ? (
				<div className={styles["problem"]}>
					<ErrorLine text={t("actionFailed")} />
				</div>
			) : null}
		</div>
	);
}

function TabView({
	session,
	active,
	run,
}: {
	session: Session;
	active: SessionTab;
	run: PaneControls["run"];
}) {
	const { t } = useMessages(messages);
	const { machine, tab, control } = active;
	const tabId = tab.id;
	const hold = useHeld(BrowserSession, { session, machine, view }, [
		"status",
		"selected",
		"frame",
		"activity",
	]);
	const read = hold.kind === "ready" ? hold.held.can.read : undefined;
	const data = hold.kind === "ready" ? hold.held.data : undefined;
	const [attempt, retry] = useState(0);
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		if (!read) return;
		let live = true;
		void read.selectTab({ tabId }, BACKGROUND_CONTEXT).catch(() => {
			if (live) setFailed(true);
		});
		return () => {
			live = false;
			void read.selectTab({ tabId: "" }, BACKGROUND_CONTEXT).catch(() => {});
		};
	}, [read, tabId, attempt]);
	if (
		failed ||
		hold.kind === "failed" ||
		(data?.selected === tabId && data.status === "error")
	)
		return (
			<div className={styles["empty"]}>
				<ErrorLine text={t("connectionFailed")} />
				<Button
					onClick={() => {
						setFailed(false);
						retry((n) => n + 1);
					}}
				>
					{t("connect")}
				</Button>
			</div>
		);
	if (!data || data.selected !== tabId || data.status !== "connected")
		return <div className={styles["empty"]}>{t("connecting")}</div>;
	const currentUrl = tab.url === "about:blank" ? "" : tab.url;
	return (
		<>
			<Toolbar tab={tab} currentUrl={currentUrl} control={control} run={run} />
			<Viewport
				activity={tab.control === "agent" ? data.activity : null}
				control={control}
				frame={data.frame?.tabId === tabId ? data.frame : null}
				currentUrl={currentUrl}
				run={run}
			/>
		</>
	);
}
