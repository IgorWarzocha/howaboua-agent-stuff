import {
	AddIcon,
	CalendarMonthIcon,
	ChatBubbleIcon,
	ChevronRightIcon,
	DescriptionIcon,
	ExpandMoreIcon,
	FolderIcon,
	FolderOpenIcon,
	HomeIcon,
	KeepIcon,
	LanIcon,
	LayersIcon,
	SearchIcon,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import type { NoteSummary, SpaceInfo } from "../contract.ts";
import { ContentIcon } from "./content-icon.tsx";
import { messages } from "../messages.ts";
import { colorForSpace, colorForType } from "./colors.ts";
import { useVault } from "./context.tsx";
import { itemFilter } from "./item-filter.ts";
import styles from "./vault.module.css";

type ExplorerTab = "places" | "tags" | "daily";

interface FolderNode {
	readonly name: string;
	readonly fullPath: string;
	readonly folders: FolderNode[];
	readonly notes: NoteSummary[];
}

interface PlaceGroup {
	readonly space: string;
	readonly name: string;
	readonly parentName: string | null;
	readonly kind: SpaceInfo["kind"];
	readonly notes: NoteSummary[];
	readonly tree: FolderNode;
}

function buildFolderTree(notes: readonly NoteSummary[]): FolderNode {
	const root: FolderNode = { name: "", fullPath: "", folders: [], notes: [] };
	const folderMap = new Map<string, FolderNode>([["", root]]);

	const ensureFolder = (folderPath: string): FolderNode => {
		const hit = folderMap.get(folderPath);
		if (hit) return hit;
		const idx = folderPath.lastIndexOf("/");
		const parentPath = idx < 0 ? "" : folderPath.slice(0, idx);
		const name = idx < 0 ? folderPath : folderPath.slice(idx + 1);
		const parent = ensureFolder(parentPath);
		const node: FolderNode = {
			name,
			fullPath: folderPath,
			folders: [],
			notes: [],
		};
		parent.folders.push(node);
		folderMap.set(folderPath, node);
		return node;
	};

	for (const note of notes) {
		const idx = note.id.startsWith("thing:") ? -1 : note.path.lastIndexOf("/");
		const dir = idx < 0 ? "" : note.path.slice(0, idx);
		ensureFolder(dir).notes.push(note);
	}

	const sortNode = (node: FolderNode) => {
		node.folders.sort((a, b) => a.name.localeCompare(b.name));
		node.notes.sort((a, b) => {
			if (a.path.endsWith("index.md") && !b.path.endsWith("index.md"))
				return -1;
			if (b.path.endsWith("index.md") && !a.path.endsWith("index.md")) return 1;
			return a.title.localeCompare(b.title);
		});
		for (const child of node.folders) sortNode(child);
	};
	sortNode(root);
	return root;
}

function PlaceIcon({ kind }: { readonly kind: SpaceInfo["kind"] }) {
	if (kind === "global") return <HomeIcon />;
	if (kind === "project") return <FolderIcon />;
	if (kind === "session") return <ChatBubbleIcon />;
	return <LayersIcon />;
}

export function VaultExplorer({
	onPicked,
	visible,
	drawer,
}: {
	readonly visible: boolean;
	readonly drawer: boolean;
	readonly onPicked?: () => void;
}) {
	const { t } = useMessages(messages);
	const {
		overview,
		spaceColors,
		route,
		spaceFilter,
		setSpaceFilter,
		includeConnected,
		setIncludeConnected,
		tagFilter,
		setTagFilter,
		typeFilter,
		setTypeFilter,
		openNote,
		openNewNoteModal,
		openTodayDaily,
		openQuickSwitcher,
	} = useVault();
	const [tab, setTab] = useState<ExplorerTab>("places");
	const [filterText, setFilterText] = useState("");
	const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(
		() => new Set(),
	);

	const activeNoteId = route.kind === "note" ? route.noteId : undefined;

	const filteredNotes = useMemo(() => {
		const all = overview?.notes ?? [];
		const matches = filterText.trim() ? itemFilter(filterText) : null;
		return all.filter((n) => {
			if (
				tagFilter &&
				!n.tags.some((tg) => tg === tagFilter || tg.startsWith(`${tagFilter}/`))
			) {
				return false;
			}
			if (typeFilter && n.noteType.toLowerCase() !== typeFilter.toLowerCase()) {
				return false;
			}
			return !matches || matches(n);
		});
	}, [filterText, overview?.notes, tagFilter, typeFilter]);

	const pinnedNotes = useMemo(
		() => filteredNotes.filter((n) => n.pinned),
		[filteredNotes],
	);

	const dailyNotes = useMemo(
		() =>
			filteredNotes
				.filter((n) => !n.id.startsWith("thing:"))
				.filter(
					(n) =>
						n.noteType === "daily" ||
						n.tags.includes("daily") ||
						/^\d{4}-\d{2}-\d{2}\.md$/.test(n.path.split("/").pop() ?? ""),
				)
				.sort((a, b) => b.path.localeCompare(a.path)),
		[filteredNotes],
	);

	const placeGroups = useMemo<PlaceGroup[]>(() => {
		const byId = new Map<string, SpaceInfo>();
		const order: string[] = [];
		for (const sp of overview?.spaces ?? []) {
			byId.set(sp.id, sp);
			order.push(sp.id);
		}
		const bucket = new Map<string, NoteSummary[]>();
		for (const note of filteredNotes) {
			let list = bucket.get(note.space);
			if (!list) {
				list = [];
				bucket.set(note.space, list);
				if (!byId.has(note.space)) order.push(note.space);
			}
			list.push(note);
		}

		const groups: PlaceGroup[] = [];
		for (const space of order) {
			const notes = bucket.get(space);
			if (!notes || notes.length === 0) continue;
			const sp = byId.get(space);
			const name = sp?.name ?? notes[0]?.spaceName ?? (space || "Global");
			const parent = sp?.parentId ? byId.get(sp.parentId) : undefined;
			const parentName =
				parent && parent.name.trim().toLowerCase() !== name.trim().toLowerCase()
					? parent.name
					: null;
			groups.push({
				space,
				name,
				parentName,
				kind: sp?.kind ?? (space ? "other" : "global"),
				notes,
				tree: buildFolderTree(notes),
			});
		}
		return groups;
	}, [filteredNotes, overview?.spaces]);

	const toggleKey = (key: string) => {
		setCollapsed((prev) => {
			const next = new Set(prev);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});
	};

	const pickNote = (noteId: string) => {
		openNote(noteId);
		onPicked?.();
	};

	const renderFolder = (space: string, node: FolderNode, depth: number) => {
		const folderKey = `folder:${space}:${node.fullPath}`;
		const isCollapsed = node.fullPath ? collapsed.has(folderKey) : false;
		return (
			<div key={node.fullPath || `root:${space}`}>
				{node.fullPath ? (
					<button
						aria-expanded={!isCollapsed}
						className={styles["treeFolder"]}
						onClick={() => toggleKey(folderKey)}
						style={{ paddingInlineStart: `${8 + depth * 14}px` }}
						type="button"
					>
						<span className={styles["treeChevron"]}>
							{isCollapsed ? <ChevronRightIcon /> : <ExpandMoreIcon />}
						</span>
						<span className={styles["treeFolderIcon"]}>
							{isCollapsed ? <FolderIcon /> : <FolderOpenIcon />}
						</span>
						<span className={styles["treeLabel"]}>{node.name}</span>
						<span className={styles["treeCount"]}>{node.notes.length}</span>
					</button>
				) : null}
				{!isCollapsed ? (
					<div>
						{node.folders.map((child) =>
							renderFolder(space, child, node.fullPath ? depth + 1 : depth),
						)}
						{node.notes.map((note) => {
							const active = note.id === activeNoteId;
							const degree = note.outLinkCount + note.backlinkCount;
							return (
								<button
									aria-current={active ? "page" : undefined}
									className={styles["treeNote"]}
									data-active={active ? "true" : undefined}
									key={note.id}
									onClick={() => pickNote(note.id)}
									style={{
										paddingInlineStart: `${(node.fullPath ? depth + 1 : depth) * 14 + 14}px`,
									}}
									title={`${note.spaceName} · ${note.path}`}
									type="button"
								>
									{note.id.startsWith("thing:") ? (
										<ContentIcon kind={note.noteType} />
									) : (
										<span
											className={styles["noteDot"]}
											style={{
												background: note.noteType
													? colorForType(note.noteType)
													: colorForSpace(note.space, spaceColors),
											}}
										/>
									)}
									<span className={styles["treeLabel"]}>{note.title}</span>
									{note.id.startsWith("thing:") && (
										<span className={styles["treeCount"]}>{note.noteType}</span>
									)}
									{degree > 0 ? (
										<span className={styles["treeCount"]}>{degree}</span>
									) : null}
								</button>
							);
						})}
					</div>
				) : null}
			</div>
		);
	};

	return (
		<aside hidden={!visible} className={styles["explorer"]}>
			<div className={styles["explorerTop"]}>
				<div className={styles["explorerHeader"]}>
					<span className={styles["explorerTitle"]}>{t("title")}</span>
					<div className={styles["iconRow"]}>
						<button
							aria-label={t("quickSwitcher")}
							className={styles["iconBtn"]}
							onClick={openQuickSwitcher}
							title={`${t("quickSwitcher")} (Ctrl/Cmd+K)`}
							type="button"
						>
							<SearchIcon />
						</button>
						<button
							aria-label={t("dailyNote")}
							className={styles["iconBtn"]}
							onClick={() => void openTodayDaily()}
							title={t("dailyNote")}
							type="button"
						>
							<CalendarMonthIcon />
						</button>
						<button
							aria-label={t("newNote")}
							className={styles["iconBtn"]}
							onClick={() => openNewNoteModal()}
							title={t("newNote")}
							type="button"
						>
							<AddIcon />
						</button>
					</div>
				</div>

				{drawer ? (
					<select
						aria-label="Space"
						className={styles["spaceSelect"]}
						value={spaceFilter === undefined ? "all" : "space:" + spaceFilter}
						onChange={(event) =>
							setSpaceFilter(
								event.target.value === "all"
									? undefined
									: event.target.value.slice(6),
							)
						}
					>
						<option value="all">
							{t("scopeAll")} (
							{overview?.spaces.reduce((n, sp) => n + sp.noteCount, 0) ?? 0})
						</option>
						{overview?.spaces.map((sp) => (
							<option key={sp.id} value={"space:" + sp.id}>
								{sp.name} ({sp.noteCount})
							</option>
						))}
					</select>
				) : (
					<div className={styles["spaceStrip"]}>
						<button
							className={styles["spacePill"]}
							data-active={spaceFilter === undefined ? "true" : undefined}
							onClick={() => setSpaceFilter(undefined)}
							type="button"
						>
							<span>{t("scopeAll")}</span>
							<span className={styles["pillCount"]}>
								{overview?.spaces.reduce((s, sp) => s + sp.noteCount, 0) ?? 0}
							</span>
						</button>
						{(overview?.spaces ?? []).map((sp) => (
							<button
								className={styles["spacePill"]}
								data-active={spaceFilter === sp.id ? "true" : undefined}
								key={sp.id || "__global"}
								onClick={() => setSpaceFilter(sp.id)}
								title={sp.name}
								type="button"
							>
								<span
									className={styles["spaceDot"]}
									style={{ background: colorForSpace(sp.id, spaceColors) }}
								/>
								<span className={styles["spacePillLabel"]}>{sp.name}</span>
								<span className={styles["pillCount"]}>{sp.noteCount}</span>
							</button>
						))}
					</div>
				)}
				{spaceFilter !== undefined ? (
					<label className={styles["sliceToggle"]}>
						<input
							checked={includeConnected}
							onChange={(e) => setIncludeConnected(e.target.checked)}
							type="checkbox"
						/>
						<span>+ connected cross-space items</span>
					</label>
				) : null}

				{/* Explorer filter & mode tabs */}
				<div className={styles["filterWrap"]}>
					<input
						aria-label="Filter items"
						className={styles["filterInput"]}
						onChange={(e) => setFilterText(e.target.value)}
						placeholder="Filter items…"
						type="search"
						value={filterText}
					/>
				</div>

				<div className={styles["explorerTabs"]} role="tablist">
					{(["places", "tags", "daily"] as const).map((nextTab) => (
						<button
							aria-selected={tab === nextTab}
							className={styles["explorerTab"]}
							data-active={tab === nextTab ? "true" : undefined}
							key={nextTab}
							onClick={() => setTab(nextTab)}
							role="tab"
							type="button"
						>
							{t(nextTab)}
						</button>
					))}
				</div>

				{tagFilter || typeFilter ? (
					<div className={styles["activeFilters"]}>
						{tagFilter ? (
							<button
								className={styles["activeFilterChip"]}
								onClick={() => setTagFilter(undefined)}
								type="button"
							>
								#{tagFilter} ×
							</button>
						) : null}
						{typeFilter ? (
							<button
								className={styles["activeFilterChip"]}
								onClick={() => setTypeFilter(undefined)}
								type="button"
							>
								type:{typeFilter} ×
							</button>
						) : null}
					</div>
				) : null}
			</div>

			<div className={styles["explorerScroll"]}>
				{tab === "places" ? (
					<>
						{pinnedNotes.length > 0 ? (
							<div className={styles["explorerSection"]}>
								<div className={styles["sectionLabel"]}>
									<KeepIcon />
									<span>{t("pinned")}</span>
								</div>
								{pinnedNotes.map((note) => (
									<button
										className={styles["treeNote"]}
										data-active={note.id === activeNoteId ? "true" : undefined}
										key={`pin-${note.id}`}
										onClick={() => pickNote(note.id)}
										title={`${note.spaceName} · ${note.path}`}
										type="button"
									>
										<span
											className={styles["noteDot"]}
											style={{
												background: colorForSpace(note.space, spaceColors),
											}}
										/>
										<span className={styles["treeLabel"]}>{note.title}</span>
										<span className={styles["treeCount"]}>
											{note.spaceName}
										</span>
									</button>
								))}
							</div>
						) : null}

						{placeGroups.length === 0 ? (
							<div className={styles["explorerEmpty"]}>
								<DescriptionIcon />
								<span>{t("emptyVault")}</span>
								<button
									className={styles["primaryBtnSmall"]}
									onClick={() => openNewNoteModal()}
									type="button"
								>
									{t("newNote")}
								</button>
							</div>
						) : (
							<div className={styles["treeRoot"]}>
								{placeGroups.map((group) => {
									const placeKey = `place:${group.space}`;
									const isCollapsed = collapsed.has(placeKey);
									const isFocused = spaceFilter === group.space;
									return (
										<div
											className={styles["treePlaceGroup"]}
											key={group.space || "__global"}
										>
											<div
												className={styles["treePlaceRow"]}
												data-active={isFocused ? "true" : undefined}
											>
												<button
													aria-expanded={!isCollapsed}
													className={styles["treePlaceToggle"]}
													onClick={() => toggleKey(placeKey)}
													type="button"
												>
													<span className={styles["treeChevron"]}>
														{isCollapsed ? (
															<ChevronRightIcon />
														) : (
															<ExpandMoreIcon />
														)}
													</span>
													<span
														className={styles["spaceDot"]}
														style={{
															background: colorForSpace(
																group.space,
																spaceColors,
															),
														}}
													/>
													<span className={styles["treeFolderIcon"]}>
														<PlaceIcon kind={group.kind} />
													</span>
													<span className={styles["treeLabel"]}>
														{group.parentName ? (
															<span className={styles["treePlaceParent"]}>
																{group.parentName} /{" "}
															</span>
														) : null}
														{group.name}
													</span>
													<span className={styles["treeCount"]}>
														{group.notes.length}
													</span>
												</button>
												<button
													aria-label={
														isFocused ? t("showAllPlaces") : t("focusPlace")
													}
													className={styles["treePlaceFocusBtn"]}
													data-active={isFocused ? "true" : undefined}
													onClick={(e) => {
														e.stopPropagation();
														setSpaceFilter(isFocused ? undefined : group.space);
													}}
													title={
														isFocused ? t("showAllPlaces") : t("focusPlace")
													}
													type="button"
												>
													<LanIcon />
												</button>
											</div>
											{!isCollapsed
												? renderFolder(group.space, group.tree, 1)
												: null}
										</div>
									);
								})}
							</div>
						)}
					</>
				) : null}

				{tab === "tags" ? (
					<div className={styles["tagList"]}>
						{(overview?.types ?? []).length > 0 ? (
							<>
								<div className={styles["sectionLabel"]}>Types</div>
								<div className={styles["chipCloud"]}>
									{(overview?.types ?? []).map(({ noteType, count }) => (
										<button
											className={styles["tagChip"]}
											data-active={typeFilter === noteType ? "true" : undefined}
											key={noteType}
											onClick={() =>
												setTypeFilter(
													typeFilter === noteType ? undefined : noteType,
												)
											}
											type="button"
										>
											<span
												className={styles["noteDot"]}
												style={{ background: colorForType(noteType) }}
											/>
											<span>{noteType}</span>
											<span className={styles["pillCount"]}>{count}</span>
										</button>
									))}
								</div>
							</>
						) : null}
						<div className={styles["sectionLabel"]}>{t("tags")}</div>
						{(overview?.tags ?? []).length === 0 ? (
							<div className={styles["mutedLine"]}>No tags yet</div>
						) : (
							<div className={styles["chipCloud"]}>
								{(overview?.tags ?? []).map(({ tag, count }) => (
									<button
										className={styles["tagChip"]}
										data-active={tagFilter === tag ? "true" : undefined}
										key={tag}
										onClick={() =>
											setTagFilter(tagFilter === tag ? undefined : tag)
										}
										type="button"
									>
										<span>#{tag}</span>
										<span className={styles["pillCount"]}>{count}</span>
									</button>
								))}
							</div>
						)}
					</div>
				) : null}

				{tab === "daily" ? (
					<div className={styles["dailyPanel"]}>
						<button
							className={styles["primaryBtnFull"]}
							onClick={() => void openTodayDaily()}
							type="button"
						>
							<CalendarMonthIcon />
							<span>Open today&apos;s note</span>
						</button>
						<div className={styles["dailyList"]}>
							{dailyNotes.map((note) => (
								<button
									className={styles["treeNote"]}
									data-active={note.id === activeNoteId ? "true" : undefined}
									key={note.id}
									onClick={() => pickNote(note.id)}
									type="button"
								>
									<span
										className={styles["noteDot"]}
										style={{ background: colorForType("daily") }}
									/>
									<span className={styles["treeLabel"]}>{note.title}</span>
									<span className={styles["treeCount"]}>{note.spaceName}</span>
								</button>
							))}
						</div>
					</div>
				) : null}
			</div>
		</aside>
	);
}
