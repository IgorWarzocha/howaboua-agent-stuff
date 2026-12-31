import { type Held, useAction, useWatch } from "@earendil-works/pi-roam/v1/web";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { NoteDetail, LibraryOverview, VaultApi } from "../contract.ts";
import { buildSpaceColorMap } from "./colors.ts";
import type { GraphGrouping } from "./graph-groups.ts";
import type { VaultRoute } from "./route.ts";

export const VAULT_READ = ["revision"] as const;

export type VaultApiHeld = Held<typeof VaultApi, typeof VAULT_READ>;

export type NewNoteRequest = {
	readonly initialTitle?: string;
	readonly initialPath?: string;
	readonly initialSpace?: string;
};

export interface VaultContextValue {
	readonly api: VaultApiHeld;
	readonly revision: string;
	readonly route: VaultRoute;
	readonly go: (next: VaultRoute) => void;
	readonly replace: (next: VaultRoute) => void;
	readonly grouping: GraphGrouping;
	readonly setGrouping: (mode: GraphGrouping) => void;
	readonly spaceFilter: string | undefined;
	readonly setSpaceFilter: (space: string | undefined) => void;
	readonly includeConnected: boolean;
	readonly setIncludeConnected: (next: boolean) => void;
	readonly tagFilter: string | undefined;
	readonly setTagFilter: (tag: string | undefined) => void;
	readonly typeFilter: string | undefined;
	readonly setTypeFilter: (type: string | undefined) => void;
	readonly overview: LibraryOverview | null;
	readonly spaceColors: ReadonlyMap<string, string>;
	readonly loadingOverview: boolean;
	readonly overviewError: string | null;
	readonly refreshOverview: () => void;
	readonly openNote: (noteId: string, anchor?: string) => void;
	readonly openedContentId: string | null;
	readonly pendingAnchor: string | null;
	readonly consumePendingAnchor: () => void;
	readonly openOrCreateLink: (
		targetRaw: string,
		fromNote?: { id: string; space: string },
		subpath?: string,
	) => Promise<void>;
	readonly openTodayDaily: (spaceOverride?: string) => Promise<void>;
	readonly openQuickSwitcher: () => void;
	readonly openNewNoteModal: (req?: NewNoteRequest) => void;
	readonly defaultWriteSpace: string;
	readonly dailyFolder: string | undefined;
}

const VaultContext = createContext<VaultContextValue | null>(null);

export function useVault(): VaultContextValue {
	const value = useContext(VaultContext);
	if (!value) throw new Error("useVault must be used within VaultProvider");
	return value;
}

export function VaultProvider({
	apiHeld,
	route,
	go,
	replace,
	initialSpace,
	dailyFolder,
	onOpenQuickSwitcher,
	onOpenNewNote,
	children,
}: {
	readonly apiHeld: VaultApiHeld;
	readonly route: VaultRoute;
	readonly go: (next: VaultRoute) => void;
	readonly replace: (next: VaultRoute) => void;
	readonly initialSpace?: string;
	readonly dailyFolder?: string;
	readonly onOpenQuickSwitcher: () => void;
	readonly onOpenNewNote: (req?: NewNoteRequest) => void;
	readonly children: ReactNode;
}) {
	const revision = useWatch(apiHeld.plain.revision) ?? 0;
	const { overlap } = useAction(apiHeld);
	const [grouping, setGrouping] = useState<GraphGrouping>("Topics");
	const [spaceFilter, setSpaceFilter] = useState<string | undefined>(
		initialSpace,
	);
	const [includeConnected, setIncludeConnected] = useState(true);
	const [tagFilter, setTagFilter] = useState<string | undefined>(undefined);
	const [typeFilter, setTypeFilter] = useState<string | undefined>(undefined);
	const [overview, setOverview] = useState<LibraryOverview | null>(null);
	const [loadingOverview, setLoadingOverview] = useState(true);
	const [overviewError, setOverviewError] = useState<string | null>(null);
	const [manualRefresh, setManualRefresh] = useState(0);
	const [completedRefresh, setCompletedRefresh] = useState(0);
	const lastRefreshRef = useRef(0);
	const [openedContentId, setOpenedContentId] = useState<string | null>(null);
	const [destination, setDestination] = useState<{
		noteId: string;
		anchor: string;
	} | null>(null);
	const pendingAnchor =
		route.kind === "note" && destination?.noteId === route.noteId
			? destination.anchor
			: null;

	const refreshOverview = useCallback(() => {
		setManualRefresh((n) => n + 1);
	}, []);

	useEffect(() => {
		let cancelled = false;
		const forceRefresh = manualRefresh !== lastRefreshRef.current;
		void overlap(async (ctx) => {
			try {
				const res = await apiHeld.plain.overview(
					{
						...(spaceFilter !== undefined ? { space: spaceFilter } : {}),
						includeConnected,
						...(forceRefresh ? { refresh: true } : {}),
					},
					ctx,
				);
				if (cancelled) return;
				// An explicit refresh can finish before a batched native change event.
				// Refetch details only once the replacement snapshot is ready.
				if (forceRefresh) {
					lastRefreshRef.current = manualRefresh;
					setCompletedRefresh(manualRefresh);
				}
				setOverview(res);
				setOverviewError(null);
				setLoadingOverview(false);
			} catch (err) {
				if (cancelled) return;
				setOverview(null);
				setOverviewError(
					err instanceof Error ? err.message : "Could not load Vault",
				);
				setLoadingOverview(false);
			}
		});
		return () => {
			cancelled = true;
		};
	}, [
		apiHeld,
		includeConnected,
		manualRefresh,
		overlap,
		revision,
		spaceFilter,
	]);

	const defaultWriteSpace = spaceFilter ?? initialSpace ?? "";
	const spaceColors = useMemo(
		() => buildSpaceColorMap((overview?.spaces ?? []).map((s) => s.id)),
		[overview?.spaces],
	);

	const openNote = useCallback(
		(noteId: string, anchor?: string) => {
			setOpenedContentId(noteId.startsWith("thing:") ? noteId : null);
			setDestination(anchor?.trim() ? { noteId, anchor: anchor.trim() } : null);
			go({ kind: "note", noteId });
		},
		[go],
	);

	const consumePendingAnchor = useCallback(() => {
		setDestination(null);
	}, []);

	const openOrCreateLink = useCallback(
		async (
			targetRaw: string,
			fromNote?: { id: string; space: string },
			subpath?: string,
		) => {
			const clean = targetRaw.trim();
			if (!clean) return;
			await overlap(async (ctx) => {
				const resolved = await apiHeld.plain.resolveTarget(
					{
						...(fromNote ? { fromNoteId: fromNote.id } : {}),
						space: fromNote?.space ?? defaultWriteSpace,
						targetRaw: clean,
					},
					ctx,
				);
				if (resolved.note) {
					openNote(resolved.note.id, subpath);
					return;
				}
				const title = clean
					.replace(/\.(md|markdown|txt)$/iu, "")
					.split("/")
					.pop()!;
				const created: NoteDetail = await apiHeld.plain.saveNote(
					{
						space: resolved.suggestedSpace,
						path: resolved.suggestedPath,
						createOnly: true,
						content: [
							"---",
							"type: concept",
							`title: ${title}`,
							"---",
							"",
							`# ${title}`,
							"",
						].join("\n"),
					},
					ctx,
				);
				openNote(created.id);
			});
		},
		[apiHeld, defaultWriteSpace, openNote, overlap],
	);

	const openTodayDaily = useCallback(
		async (spaceOverride?: string) => {
			await overlap(async (ctx) => {
				const daily = await apiHeld.plain.openDaily(
					{
						space: spaceOverride ?? defaultWriteSpace,
						...(dailyFolder ? { folder: dailyFolder } : {}),
					},
					ctx,
				);
				openNote(daily.id);
			});
		},
		[apiHeld, dailyFolder, defaultWriteSpace, openNote, overlap],
	);

	const value = useMemo<VaultContextValue>(
		() => ({
			api: apiHeld,
			revision: `${revision}:${completedRefresh}`,
			route,
			go,
			replace,
			grouping,
			setGrouping,
			spaceFilter,
			setSpaceFilter,
			includeConnected,
			setIncludeConnected,
			tagFilter,
			setTagFilter,
			typeFilter,
			setTypeFilter,
			overview,
			spaceColors,
			loadingOverview,
			overviewError,
			refreshOverview,
			openNote,
			openedContentId,
			pendingAnchor,
			consumePendingAnchor,
			openOrCreateLink,
			openTodayDaily,
			openQuickSwitcher: onOpenQuickSwitcher,
			openNewNoteModal: onOpenNewNote,
			defaultWriteSpace,
			dailyFolder,
		}),
		[
			apiHeld,
			completedRefresh,
			consumePendingAnchor,
			dailyFolder,
			defaultWriteSpace,
			go,
			grouping,
			includeConnected,
			loadingOverview,
			onOpenNewNote,
			onOpenQuickSwitcher,
			openNote,
			openOrCreateLink,
			openTodayDaily,
			overview,
			spaceColors,
			overviewError,
			openedContentId,
			pendingAnchor,
			refreshOverview,
			replace,
			revision,
			route,
			spaceFilter,
			tagFilter,
			typeFilter,
		],
	);

	return (
		<VaultContext.Provider value={value}>{children}</VaultContext.Provider>
	);
}
