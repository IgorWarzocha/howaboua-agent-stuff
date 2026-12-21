import { Button } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import {
	type Access,
	AutoAwesomeIcon,
	CheckIcon,
	ComputerIcon,
	ErrorLine,
	Menu,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { TabStrip } from "./tab-strip.tsx";
import { Toolbar } from "./browser-toolbar.tsx";
import styles from "./browser.module.css";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { BrowserSession, BrowserFocus } from "./contract.ts";
import type { BrowserSpot } from "./contract.web.ts";
import { Viewport } from "./viewport.tsx";
import { messages } from "./messages.ts";

// One pane per session in this document. Phone/desktop layout swaps remount it;
// a different window needs a separate viewport and control lease.
const view = crypto.getRandomValues(new Uint32Array(4)).join("-");
export type PaneControls = {
	control: Access<typeof BrowserSession, "control"> | undefined;
	run: (action: () => Promise<unknown>) => void;
};

const READ = [
	"status",
	"manual",
	"occupied",
	"agentTab",
	"activity",
	"currentUrl",
	"error",
	"tabs",
	"frame",
] as const;

export function BrowserPaneView({ session }: SidePartProps<BrowserSpot>) {
	const { t } = useMessages(messages);
	const list = useMachines(session);
	const focus = useHeld(BrowserFocus, { session }, ["machine"] as const);
	const agent = focus.kind === "ready" ? focus.held.data.machine : undefined;
	const [selected, select] = useState<MachineId>();
	const choices =
		list.kind === "ready"
			? list.rows.filter((row) => row.access !== "none" && row.agentsWork)
			: [];
	const agentDevice = choices.find((row) => row.machine === agent);
	const machine =
		choices.length === 1
			? choices[0]?.machine
			: (choices.find((row) => row.machine === selected)?.machine ??
				agentDevice?.machine);
	const devices =
		choices.length > 1 ? (
			<>
				<Menu.Item icon={<AutoAwesomeIcon />} onClick={() => select(undefined)}>
					{agentDevice ? t("follow") + " · " + agentDevice.name : t("follow")}
				</Menu.Item>
				{choices.map((row) => (
					<Menu.Item
						icon={selected === row.machine ? <CheckIcon /> : <ComputerIcon />}
						key={row.machine}
						onClick={() => select(row.machine)}
					>
						{row.name}
					</Menu.Item>
				))}
			</>
		) : null;
	return (
		<div className={styles.pane} data-main-foot="">
			{machine ? (
				<MachineView
					key={JSON.stringify([session, machine])}
					session={session}
					machine={machine}
					devices={devices}
					select={select}
					follow={agentDevice ? () => select(undefined) : undefined}
				/>
			) : (
				<div className={styles.empty}>
					<DevicePicker>{devices}</DevicePicker>
					{list.kind === "failed" && t("devicesFailed")}
					{(list.kind === "unavailable" ||
						(list.kind === "ready" && !choices.length)) &&
						t("unavailable")}
				</div>
			)}
		</div>
	);
}

function DevicePicker({ children }: { children: ReactNode }) {
	const { t } = useMessages(messages);
	if (!children) return null;
	return (
		<Menu.Root>
			<Menu.Trigger render={<Button iconStart={<ComputerIcon />} />}>
				{t("chooseMachine")}
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner sideOffset={4}>
					<Menu.Popup>{children}</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}

function MachineView({
	devices,
	session,
	machine,
	select,
	follow,
}: {
	session: SidePartProps<BrowserSpot>["session"];
	machine: MachineId;
	select: (machine?: MachineId) => void;
	devices: ReactNode;
	follow: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(BrowserSession, { session, machine, view }, READ);
	const read = hold.kind === "ready" ? hold.held.data : undefined;
	const permitted = hold.kind === "ready" ? hold.held.can.control : undefined;
	const manual = read?.manual ?? false;
	const occupied = read?.occupied;
	const agentTab = read?.agentTab;

	const control = occupied ? undefined : permitted;
	const status = read?.status ?? "disconnected";
	const currentUrl =
		read?.currentUrl === "about:blank" ? "" : (read?.currentUrl ?? "");
	const error = read?.error ?? "";
	const tabs = read?.tabs ?? [];
	const frame = read?.frame ?? null;
	const activeTab = tabs.find((tab) => tab.active)?.id;
	const [failed, setFailed] = useState(false);
	const opened = useRef(false);
	const [opening, setOpening] = useState(false);

	const connect = () => {
		if (!control) return;
		void control
			.connect({}, BACKGROUND_CONTEXT)
			.catch(() => setFailed(true))
			.finally(() => setOpening(false));
	};
	useEffect(() => {
		if (!control || opened.current) return;
		opened.current = true;
		if (status === "disconnected") connect();
	});
	useEffect(() => {
		if (manual && status === "connected") select(machine);
	}, [manual, status, machine, select]);

	if (hold.kind !== "ready" || !hold.held.can.read) {
		if (hold.kind === "loading") return null;
		return (
			<div className={styles.empty}>
				<DevicePicker>{devices}</DevicePicker>
				{hold.kind === "failed" ? t("browserFailed") : t("browserUnavailable")}
			</div>
		);
	}

	const run = (fn: () => Promise<unknown>) => {
		setFailed(false);
		void fn().catch(() => setFailed(true));
	};

	if (status !== "connected") {
		return (
			<div className={styles.empty}>
				<DevicePicker>{devices}</DevicePicker>
				{control ? (
					<Button
						disabled={opening || status === "connecting"}
						onClick={() => {
							setFailed(false);
							setOpening(true);
							connect();
						}}
					>
						{opening || status === "connecting"
							? t("connecting")
							: t("connect")}
					</Button>
				) : occupied ? (
					t("occupied")
				) : (
					t("noControl")
				)}
				<ErrorLine
					text={
						failed || error || status === "error"
							? t("connectionFailed")
							: undefined
					}
				/>
			</div>
		);
	}

	const transfer = () => {
		if (!control) return;
		run(async () => {
			await control.takeover({ manual: !manual }, BACKGROUND_CONTEXT);
			if (manual) follow?.();
		});
	};
	return (
		<>
			<TabStrip
				tabs={tabs}
				agentTab={agentTab}
				activeTab={activeTab}
				control={control}
				run={run}
			/>
			<Toolbar
				key={activeTab}
				currentUrl={currentUrl}
				tabId={frame?.tabId}
				manual={manual}
				browsing={!!read?.activity}
				control={control}
				run={run}
				transfer={transfer}
				devices={devices}
			/>
			{failed || error ? (
				<div className={styles.problem}>
					<ErrorLine text={t("actionFailed")} />
				</div>
			) : null}
			<Viewport
				activity={manual ? null : (read?.activity ?? null)}
				control={control}
				frame={frame}
				currentUrl={currentUrl}
				run={run}
			/>
		</>
	);
}
