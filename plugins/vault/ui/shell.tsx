// Lean Roam-native Vault shell used by the standalone App, Coding sidebar Thing view, and Workspace tab.
import { Tooltip } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	type AppProps,
	CloseIcon,
	CalendarMonthIcon,
	ErrorLine,
	FolderOpenIcon,
	inEffectOf,
	LanIcon,
	NotAvailable,
	SearchIcon,
	Settings,
	type ThingViewProps,
	useHeld,
	useSheet,
	useMessages,
	useThings,
	useWatch,
	type ViewRoute,
	type WorkspaceViewProps,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { VaultApi, VaultKind } from "../contract.ts";
import { useContentKinds } from "./content-kinds.ts";
import { messages } from "../messages.ts";
import {
	type NewNoteRequest,
	useVault,
	VAULT_READ,
	VaultProvider,
} from "./context.tsx";
import { useVaultViewport } from "./visible-viewport.ts";
import { VaultExplorer } from "./explorer.tsx";
import { GraphCanvas } from "./graph-view.tsx";
import {
	isSwitcherShortcut,
	NewNoteModal,
	QuickSwitcherModal,
} from "./modals.tsx";
import { NoteView } from "./note-view.tsx";
import { SETTINGS_ROUTE, type VaultRoute } from "./route.ts";
import styles from "./vault.module.css";

function VaultStage({
	route,
	narrow,
}: {
	readonly route: VaultRoute;
	readonly narrow: boolean;
}) {
	const { openNote, openOrCreateLink } = useVault();
	switch (route.kind) {
		case "graph":
			return (
				<GraphCanvas
					onCreateGhost={(label) => void openOrCreateLink(label)}
					onOpenNote={openNote}
				/>
			);
		case "note":
			return (
				<NoteView narrow={narrow} key={route.noteId} noteId={route.noteId} />
			);
		case "settings":
			return null;
	}
}

function VaultShellBody({ route }: { readonly route: VaultRoute }) {
	const { t } = useMessages(messages);
	const { go, openTodayDaily, openQuickSwitcher } = useVault();
	const shell = useRef<HTMLDivElement>(null);
	useVaultViewport(shell);
	const [narrow, setNarrow] = useState(false);
	const [sidebarOpen, setSidebarOpen] = useState(true);
	const drawer = useSheet();
	const drawerOpen = drawer.isOpen("explorer");
	// Workspace tabs also change notes without navigating the host page.
	const closeDrawer = drawer.close;
	const destination = route.kind === "note" ? route.noteId : route.kind;
	useLayoutEffect(() => {
		closeDrawer();
	}, [closeDrawer, narrow, destination]);
	const explorerLabel = narrow && drawerOpen ? "Close Explorer" : t("explorer");
	const explorerOpen = narrow ? drawerOpen : sidebarOpen;

	useLayoutEffect(() => {
		const el = shell.current;
		if (!el) return;
		// The workspace pane can be much narrower than the browser.
		const measure = () =>
			setNarrow(el.clientWidth < (route.kind === "note" ? 1080 : 640));
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	}, [route.kind]);

	useEffect(() => {
		const el = shell.current;
		if (!el) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (
				!e.defaultPrevented &&
				!e.isComposing &&
				isSwitcherShortcut(e) &&
				(e.composedPath().includes(el) || e.target === el.closest("main"))
			) {
				e.preventDefault();
				e.stopPropagation();
				// With no control focused, return to Vault rather than the host frame.
				if (e.target === el.closest("main")) el.focus({ preventScroll: true });
				openQuickSwitcher();
			}
		};
		// Handle Vault shortcuts before the host's window-level search shortcut.
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [openQuickSwitcher]);

	return (
		<div
			className={styles["vaultShell"]}
			ref={shell}
			tabIndex={-1}
			data-drawer={narrow && drawerOpen ? "true" : undefined}
		>
			<nav aria-label="Vault navigation" className={styles["ribbon"]}>
				<button
					aria-label={explorerLabel}
					aria-pressed={explorerOpen}
					className={styles["ribbonBtn"]}
					data-active={explorerOpen ? "true" : undefined}
					onClick={() =>
						narrow
							? drawerOpen
								? drawer.close()
								: drawer.open("explorer")
							: setSidebarOpen(!sidebarOpen)
					}
					title={explorerLabel}
					type="button"
				>
					{narrow && drawerOpen ? <CloseIcon /> : <FolderOpenIcon />}
				</button>
				<button
					aria-label={t("graph")}
					className={styles["ribbonBtn"]}
					data-active={route.kind === "graph" ? "true" : undefined}
					onClick={() => {
						drawer.close();
						go({ kind: "graph" });
					}}
					title={t("graph")}
					type="button"
				>
					<LanIcon />
				</button>
				<button
					aria-label={t("dailyNote")}
					className={styles["ribbonBtn"]}
					onClick={() => void openTodayDaily()}
					title={t("dailyNote")}
					type="button"
				>
					<CalendarMonthIcon />
				</button>
				<button
					aria-label={t("quickSwitcher")}
					className={styles["ribbonBtn"]}
					onClick={openQuickSwitcher}
					title={`${t("quickSwitcher")} (Ctrl/Cmd+K)`}
					type="button"
				>
					<SearchIcon />
				</button>
			</nav>

			<VaultExplorer
				visible={explorerOpen}
				drawer={narrow}
				onPicked={drawer.close}
			/>

			<main className={styles["vaultStage"]}>
				<VaultStage narrow={narrow} route={route} />
			</main>
		</div>
	);
}

function VaultDailyFolderReader({
	workspace,
	onChange,
}: {
	readonly workspace: WorkspaceId;
	readonly onChange: (folder: string | undefined) => void;
}) {
	const listed = useThings(workspace, { kind: VaultKind });
	const row =
		listed.kind === "ready"
			? inEffectOf(listed.rows, VaultKind.name)
			: undefined;
	const targetWs = row ? (row.from ?? workspace) : undefined;
	const held = useHeld(
		VaultKind.contract,
		row && targetWs ? { workspace: targetWs, thing: row.thing } : undefined,
		["dailyFolder"] as const,
	);
	const source =
		held.kind === "ready"
			? (held.held.can.configure ?? held.held.can.read)
			: undefined;
	const dailyFolder = useWatch(source?.dailyFolder);
	useEffect(() => {
		onChange(dailyFolder);
	}, [dailyFolder, onChange]);
	return null;
}

function VaultExperience({
	route,
	initialSpace,
	dailyFolder,
}: {
	readonly route: ViewRoute<VaultRoute>;
	readonly initialSpace?: string;
	readonly dailyFolder?: string;
}) {
	const hold = useHeld(
		VaultApi,
		{ contentKinds: useContentKinds() },
		VAULT_READ,
	);
	const modals = useSheet();
	const [newNoteReq, setNewNoteReq] = useState<NewNoteRequest | null>(null);

	switch (hold.kind) {
		case "loading":
			return null;
		case "unavailable":
			return (
				<div className={styles["fullState"]}>
					{hold.why ? <ErrorLine text={hold.why} /> : <NotAvailable />}
				</div>
			);
		case "failed":
			return (
				<div className={styles["fullState"]}>
					<ErrorLine text={hold.error} />
				</div>
			);
		case "ready":
			return (
				<Tooltip.Provider delay={300}>
					<VaultProvider
						apiHeld={hold.held}
						{...(dailyFolder ? { dailyFolder } : {})}
						go={route.go}
						{...(initialSpace !== undefined ? { initialSpace } : {})}
						key={initialSpace ?? "__all"}
						onOpenNewNote={(req) => {
							setNewNoteReq(req ?? {});
							modals.open("new");
						}}
						onOpenQuickSwitcher={() => modals.open("switcher")}
						replace={route.replace}
						route={route.value}
					>
						<VaultShellBody route={route.value} />
						<QuickSwitcherModal
							onClose={modals.close}
							open={modals.isOpen("switcher")}
						/>
						<NewNoteModal
							onClose={modals.close}
							request={modals.isOpen("new") ? newNoteReq : null}
						/>
					</VaultProvider>
				</Tooltip.Provider>
			);
	}
}

export function VaultAppView({ focus, route }: AppProps<VaultRoute>) {
	const ws = focus?.kind === "workspace" ? focus.workspace : undefined;
	const [dailyFolder, setDailyFolder] = useState<string | undefined>(undefined);
	if (
		route.value.kind === "settings" &&
		focus &&
		(focus.kind === "workspace" || focus.kind === "thing")
	) {
		return <Settings target={focus} />;
	}
	return (
		<>
			{ws ? (
				<VaultDailyFolderReader onChange={setDailyFolder} workspace={ws} />
			) : null}
			<VaultExperience
				{...(dailyFolder ? { dailyFolder } : {})}
				route={route}
			/>
		</>
	);
}

export function CodingHostedVaultView({
	workspace,
	thing,
	route,
}: ThingViewProps<typeof VaultKind, readonly [], VaultRoute>) {
	const held = useHeld(VaultKind.contract, { workspace, thing }, [
		"dailyFolder",
	] as const);
	const source =
		held.kind === "ready"
			? (held.held.can.configure ?? held.held.can.read)
			: undefined;
	const dailyFolder = useWatch(source?.dailyFolder);
	return (
		<VaultExperience {...(dailyFolder ? { dailyFolder } : {})} route={route} />
	);
}

export function ProjectVaultView({
	workspace,
}: WorkspaceViewProps<readonly []>) {
	const [dailyFolder, setDailyFolder] = useState<string | undefined>(undefined);
	const [current, setCurrent] = useState<VaultRoute>({ kind: "graph" });
	const localRoute: ViewRoute<VaultRoute> = {
		value: current,
		inner: [],
		go: (next) => {
			if (next.kind === SETTINGS_ROUTE.kind) return;
			setCurrent(next);
		},
		replace: (next) => {
			if (next.kind === SETTINGS_ROUTE.kind) return;
			setCurrent(next);
		},
	};
	return (
		<>
			<VaultDailyFolderReader onChange={setDailyFolder} workspace={workspace} />
			<VaultExperience
				{...(dailyFolder ? { dailyFolder } : {})}
				initialSpace={workspace}
				route={localRoute}
			/>
		</>
	);
}
