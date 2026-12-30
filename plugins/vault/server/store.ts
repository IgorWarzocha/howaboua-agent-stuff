// VaultServiceHost: zero-SQLite native Roam adapter over Workspaces and Roam Documents,
// indexed in-memory by the Blood-compiled Oxide WASM engine.
import {
	callerKeyOf,
	int,
	invalid,
	type Static,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import type {
	Backlink,
	CompletionItem,
	DiagnosticItem,
	EmbedResult,
	GraphData,
	NoteDetail,
	NoteSummary,
	OutgoingLink,
	OverviewResult,
	SaveNoteInput,
	SearchHit,
	SpaceInfo,
	UnlinkedMention,
} from "../contract.ts";
import { MAX_NOTE_BYTES } from "../contract.ts";
import {
	defaultDailyTemplate,
	normalizeNotePath,
	updateFrontmatter,
} from "../markdown.ts";
import {
	type OxideSpaceScope,
	OxideVaultIndex,
	oxideLinkMention,
	oxideResolveDaily,
} from "../oxide/bridge.ts";
import {
	type RoamContext,
	type RoamFacetHost,
	vaultPlugin,
} from "../plugin.ts";
import { assignTopics } from "./topics.ts";
import { samePlaceContent } from "./content.ts";
import { AccessChecker, toRoamCaller, type VaultCaller } from "./access.ts";
import {
	type DocumentWatches,
	followDocuments,
	type ViewerContext,
} from "./document-watches.ts";
import { normalizeDailyFolder, readDailyFolderForSpace } from "./kind.ts";
import {
	type DecodedNoteMeta,
	decodeNoteMeta,
	type LinkRow,
	mapOxideGraphOut,
	type NoteRow,
	type ResolvedSpaceScope,
	resolveSpaceFilter,
	selectSpaceSlice,
	toOxideNotes,
	toStoredLinks,
} from "./links.ts";
import {
	createDocumentNote,
	type DiscoveredWorkspace,
	discoverSnapshot,
	getPiWorkspaceId,
	readDocumentMarkdown,
	resolveWorkspaceId,
	spacePathKey,
	writeDocumentNote,
} from "./roam-source.ts";

const SNAPSHOT_TTL_MS = 5_000;
function snapshotKey(caller: VaultCaller) {
	const key = callerKeyOf(toRoamCaller(caller));
	return caller.kind === "person" ? key + "|" + caller.contentKinds : key;
}

const MAX_CACHED_CALLERS = 16;

function restrictedScope(spaces: Iterable<string>): OxideSpaceScope {
	return { restrictSpaces: true, allowedSpaces: [...spaces] };
}

async function ensureFilteredSpaceAccessible(
	scope: ResolvedSpaceScope,
	raw: string | undefined,
	snap: CallerSnapshot,
	access: AccessChecker,
) {
	if (scope.kind !== "filtered" || snap.workspaceMap.has(scope.primary)) return;
	if (!(await access.canReadSpace(scope.primary))) {
		throw invalid("args", "You do not have access to this space");
	}
	throw invalid("args", `Space "${raw?.trim() ?? scope.primary}" not found`);
}

const WIKILINK_UNSAFE_RE = /[\]|#\r\n]/;

function stripNoteExtension(path: string): string {
	return path.replace(/\.(?:markdown|md|txt)$/iu, "");
}

function stemOfNotePath(path: string): string {
	const slash = path.lastIndexOf("/");
	const base = slash === -1 ? path : path.slice(slash + 1);
	return stripNoteExtension(base);
}

function resolveUnambiguousMentionTarget(
	oxideIndex: OxideVaultIndex,
	source: { readonly space: string; readonly path: string },
	target: {
		readonly id: string;
		readonly title: string;
		readonly path: string;
	},
	scope: OxideSpaceScope,
): string | undefined {
	const rawCandidates = [
		target.title.trim(),
		stemOfNotePath(target.path).trim(),
		stripNoteExtension(target.path).trim(),
		target.path.trim(),
	];
	const seen = new Set<string>();
	for (const candidate of rawCandidates) {
		if (!candidate || WIKILINK_UNSAFE_RE.test(candidate)) continue;
		const key = candidate.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		const byCaller = oxideIndex.resolveTarget({
			sourceSpace: source.space,
			sourcePath: source.path,
			targetRaw: candidate,
			kind: "wikilink",
			scope,
		});
		if (!byCaller.found || byCaller.note_id !== target.id) continue;
		return candidate;
	}
	return undefined;
}

const UNRESTRICTED_SCOPE: OxideSpaceScope = {
	restrictSpaces: false,
	allowedSpaces: [],
};

export const VaultServiceHost = vaultPlugin.local("service-host", {
	version: 1,
	params: {},
	members: { revision: int() },
});

export interface VaultService {
	followRevision(
		caller: VaultCaller,
		ctx: ViewerContext,
		notify: () => void,
	): Promise<void>;
	overview(
		caller: VaultCaller,
		opts: { space?: string; includeConnected?: boolean; refresh?: boolean },
		ctx: RoamContext,
	): Promise<OverviewResult>;
	getNote(
		caller: VaultCaller,
		ref: { id?: string; space?: string; path?: string },
		ctx: RoamContext,
	): Promise<NoteDetail>;
	getNoteByPath(
		caller: VaultCaller,
		space: string | undefined,
		path: string,
		ctx: RoamContext,
	): Promise<NoteDetail | null>;
	saveNote(
		caller: VaultCaller,
		input: Static<typeof SaveNoteInput>,
		ctx: RoamContext,
		authorOverride?: string,
	): Promise<NoteDetail>;
	togglePin(
		caller: VaultCaller,
		id: string,
		pinned: boolean,
		ctx: RoamContext,
	): Promise<NoteSummary>;
	openDaily(
		caller: VaultCaller,
		opts: { date?: string; space?: string; folder?: string; append?: string },
		ctx: RoamContext,
	): Promise<NoteDetail>;
	search(
		caller: VaultCaller,
		opts: {
			query: string;
			space?: string;
			includeConnected?: boolean;
			tag?: string;
			noteType?: string;
			limit?: number;
		},
		ctx: RoamContext,
	): Promise<SearchHit[]>;
	graph(
		caller: VaultCaller,
		opts: {
			space?: string;
			includeConnected?: boolean;
			centerNoteId?: string;
			depth?: number;
			includeGhosts?: boolean;
			includeOrphans?: boolean;
			tag?: string;
			noteType?: string;
		},
		ctx: RoamContext,
	): Promise<GraphData>;
	resolveTarget(
		caller: VaultCaller,
		opts: { fromNoteId?: string; space?: string; targetRaw: string },
		ctx: RoamContext,
	): Promise<{
		note: NoteSummary | null;
		suggestedPath: string;
		suggestedSpace: string;
	}>;
	diagnose(
		caller: VaultCaller,
		opts: { noteId?: string; space?: string },
		ctx: RoamContext,
	): Promise<DiagnosticItem[]>;
	unlinkedMentions(
		caller: VaultCaller,
		noteId: string,
		ctx: RoamContext,
	): Promise<UnlinkedMention[]>;
	linkMention(
		caller: VaultCaller,
		opts: {
			sourceNoteId: string;
			targetNoteId: string;
			line: number;
			matchedText: string;
		},
		ctx: RoamContext,
	): Promise<boolean>;
	complete(
		caller: VaultCaller,
		opts: {
			query: string;
			mode?: "link" | "tag";
			fromNoteId?: string;
			space?: string;
			dailyFolder?: string;
		},
		ctx: RoamContext,
	): Promise<CompletionItem[]>;
	embed(
		caller: VaultCaller,
		opts: {
			fromNoteId?: string;
			space?: string;
			targetRaw: string;
			subpath?: string;
			subpathKind?: "none" | "heading" | "block";
		},
		ctx: RoamContext,
	): Promise<EmbedResult>;
}

function todayIsoLocal(): string {
	const d = new Date();
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	return `${y}-${m}-${day}`;
}

interface CallerSnapshot {
	readonly callerKey: string;
	readonly fetchedAt: number;
	readonly revision: number;
	readonly piId: string;
	readonly grantPlaces: ReadonlySet<WorkspaceId>;
	workspaces: DiscoveredWorkspace[];
	workspaceMap: Map<string, DiscoveredWorkspace>;
	spaceNames: Map<string, string>;
	notes: NoteRow[];
	notesById: Map<string, NoteRow>;
	decodedMeta: Map<string, DecodedNoteMeta>;
	topics: Map<string, string>;
	links: LinkRow[];
	linksBySource: Map<string, LinkRow[]>;
	linksByTarget: Map<string, LinkRow[]>;
}

function indexLinkLists(links: readonly LinkRow[]): {
	linksBySource: Map<string, LinkRow[]>;
	linksByTarget: Map<string, LinkRow[]>;
} {
	const linksBySource = new Map<string, LinkRow[]>();
	const linksByTarget = new Map<string, LinkRow[]>();
	for (const link of links) {
		let srcList = linksBySource.get(link.sourceId);
		if (!srcList) {
			srcList = [];
			linksBySource.set(link.sourceId, srcList);
		}
		srcList.push(link);
		if (link.targetId) {
			let tgtList = linksByTarget.get(link.targetId);
			if (!tgtList) {
				tgtList = [];
				linksByTarget.set(link.targetId, tgtList);
			}
			tgtList.push(link);
		}
	}
	return { linksBySource, linksByTarget };
}

function computeLinksWithOxide(
	oxideIndex: OxideVaultIndex,
	notes: readonly NoteRow[],
	spaceNames: ReadonlyMap<string, string>,
	decodedMeta: ReadonlyMap<string, DecodedNoteMeta>,
): LinkRow[] {
	oxideIndex.syncVault(toOxideNotes(notes, spaceNames, decodedMeta), []);
	if (notes.length === 0) return [];
	const resolvedBatch = oxideIndex.buildLinksBatch(notes.map((n) => n.id));
	const perSourceIdx = new Map<string, number>();
	const links: LinkRow[] = [];
	for (const r of resolvedBatch) {
		const idx = perSourceIdx.get(r.source_id) ?? 0;
		perSourceIdx.set(r.source_id, idx + 1);
		links.push({
			key: `${r.source_id}\t${idx}\t${r.target_raw.toLowerCase().slice(0, 120)}`,
			sourceId: r.source_id,
			targetRaw: r.target_raw,
			targetId: r.target_id,
			targetLabel: r.target_label,
			context: r.context,
		});
	}
	oxideIndex.setLinks(toStoredLinks(links));
	return links;
}

export function serveVaultService(
	host: RoamFacetHost,
	deps: { onReady: (service: VaultService) => void },
) {
	host.serve(VaultServiceHost, (_params, self) => {
		const runtimeReg = self.registry(ServerRuntime);

		// Persistent stateful Blood WASM index + short-TTL per-caller snapshot cache (zero SQLite).
		const oxideIndex = new OxideVaultIndex();
		const snapshots = new Map<string, CallerSnapshot>();
		const loading = new Map<string, Promise<CallerSnapshot>>();
		let syncedSnap: CallerSnapshot | null = null;

		const revisionListeners = new Set<() => void>();
		const viewers = new Map<string, Set<DocumentWatches>>();
		let revision = 0;
		const revisionW = self.writable(revision);
		const revisionOut = self.derive([revisionW], ([v]) => v);

		const bumpRevision = () => {
			revision += 1;
			revisionW.set(revision);
			for (const fn of revisionListeners) fn();
		};

		const invalidateAll = () => {
			snapshots.clear();
			loading.clear();
			syncedSnap = null;
			bumpRevision();
		};

		const ensureOxideSynced = (snap: CallerSnapshot) => {
			if (syncedSnap?.links === snap.links) {
				return;
			}
			syncedSnap = null;
			oxideIndex.syncVault(
				toOxideNotes(snap.notes, snap.spaceNames, snap.decodedMeta),
				toStoredLinks(snap.links),
			);
			syncedSnap = snap;
		};

		const buildSnapshot = async (
			cKey: string,
			access: AccessChecker,
			ctx: RoamContext,
			cached: CallerSnapshot | undefined,
		): Promise<CallerSnapshot> => {
			const discovered = await discoverSnapshot(
				runtimeReg.value,
				access,
				ctx,
				cached?.notesById,
				viewers.get(cKey),
			);
			const spaceNames = new Map<string, string>([["", "Global"]]);
			for (const ws of discovered.workspaces) {
				spaceNames.set(ws.space, ws.name);
			}
			// Reuse only after fresh ACL checks and reads, in the same index order.
			if (
				cached &&
				cached.notes.length === discovered.notes.length &&
				discovered.notes.every(
					(note, i) =>
						note === cached.notes[i] &&
						spaceNames.get(note.space) === cached.spaceNames.get(note.space),
				)
			) {
				return { ...cached, ...discovered, spaceNames, fetchedAt: Date.now() };
			}
			const notesById = new Map<string, NoteRow>();
			const decodedMeta = new Map<string, DecodedNoteMeta>();
			for (const n of discovered.notes) {
				notesById.set(n.id, n);
				decodedMeta.set(n.id, decodeNoteMeta(n));
			}

			syncedSnap = null;
			const links = computeLinksWithOxide(
				oxideIndex,
				discovered.notes,
				spaceNames,
				decodedMeta,
			);
			const { linksBySource, linksByTarget } = indexLinkLists(links);

			const snap: CallerSnapshot = {
				callerKey: cKey,
				fetchedAt: Date.now(),
				revision,
				piId: discovered.piId,
				grantPlaces: discovered.grantPlaces,
				workspaces: discovered.workspaces,
				workspaceMap: discovered.workspaceMap,
				spaceNames,
				notes: discovered.notes,
				notesById,
				topics:
					access.caller.kind === "person"
						? assignTopics(discovered.notes, decodedMeta)
						: new Map(),
				decodedMeta,
				links,
				linksBySource,
				linksByTarget,
			};

			syncedSnap = snap;
			return snap;
		};

		const getSnapshot = async (
			caller: VaultCaller,
			access: AccessChecker,
			ctx: RoamContext,
			forceRefresh = false,
		): Promise<CallerSnapshot> => {
			const cKey = snapshotKey(caller);
			const cached = snapshots.get(cKey);
			const now = Date.now();
			if (
				!forceRefresh &&
				cached &&
				cached.revision === revision &&
				now - cached.fetchedAt < SNAPSHOT_TTL_MS &&
				(caller.kind !== "person" ||
					(await runtimeReg.value.host.root(
						(root) => samePlaceContent(root, access, cached.workspaces),
						ctx,
					)))
			) {
				return cached;
			}

			const pending = loading.get(cKey);
			if (!forceRefresh && pending) return pending;
			const work = buildSnapshot(cKey, access, ctx, cached);
			const committed: Promise<CallerSnapshot> = work
				.then((snap) => {
					// Writes and newer forced reads supersede this load.
					if (loading.get(cKey) !== committed) {
						return getSnapshot(
							caller,
							new AccessChecker(caller, runtimeReg.value, ctx),
							ctx,
						);
					}
					if (snapshots.size >= MAX_CACHED_CALLERS && !snapshots.has(cKey)) {
						const oldest = snapshots.keys().next().value;
						if (oldest !== undefined) snapshots.delete(oldest);
					}
					snapshots.set(cKey, snap);
					for (const viewer of viewers.get(cKey) ?? []) viewer.retain(snap);

					return snap;
				})
				.finally(() => {
					if (loading.get(cKey) === committed) loading.delete(cKey);
				});
			loading.set(cKey, committed);
			return committed;
		};

		const toSummary = (note: NoteRow, snap: CallerSnapshot): NoteSummary => {
			const meta = snap.decodedMeta.get(note.id) ?? decodeNoteMeta(note);
			return {
				id: note.id,
				space: note.space,
				spaceName: snap.spaceNames.get(note.space) ?? (note.space || "Global"),
				path: note.path,
				title: note.title,
				description: note.description,
				noteType: note.noteType,
				tags: meta.tags,
				aliases: meta.aliases,
				pinned: note.pinned,
				outLinkCount: snap.linksBySource.get(note.id)?.length ?? 0,
				backlinkCount: snap.linksByTarget.get(note.id)?.length ?? 0,
				updatedAt: note.updatedAt,
				createdAt: note.createdAt,
				updatedBy: note.updatedBy,
			};
		};

		const hydrateDetail = (note: NoteRow, snap: CallerSnapshot): NoteDetail => {
			const outgoing: OutgoingLink[] = [];
			const backlinks: Backlink[] = [];

			for (const link of snap.linksBySource.get(note.id) ?? []) {
				const target = link.targetId
					? snap.notesById.get(link.targetId)
					: undefined;
				outgoing.push({
					targetRaw: link.targetRaw,
					targetId: target ? target.id : null,
					targetTitle: target
						? target.title
						: link.targetLabel || link.targetRaw,
					targetPath: target ? target.path : null,
					targetSpace: target ? target.space : null,
					label: link.targetLabel || link.targetRaw,
					resolved: Boolean(target),
				});
			}

			for (const link of snap.linksByTarget.get(note.id) ?? []) {
				const source = snap.notesById.get(link.sourceId);
				if (source) {
					backlinks.push({
						sourceId: source.id,
						sourceSpace: source.space,
						sourceSpaceName:
							snap.spaceNames.get(source.space) ?? (source.space || "Global"),
						sourcePath: source.path,
						sourceTitle: source.title,
						sourceType: source.noteType,
						context: link.context,
					});
				}
			}

			const meta = snap.decodedMeta.get(note.id) ?? decodeNoteMeta(note);
			return {
				id: note.id,
				space: note.space,
				spaceName: snap.spaceNames.get(note.space) ?? (note.space || "Global"),
				path: note.path,
				title: note.title,
				description: note.description,
				noteType: note.noteType,
				tags: meta.tags,
				aliases: meta.aliases,
				properties: meta.properties,
				content: note.content,
				pinned: note.pinned,
				createdBy: note.createdBy,
				updatedBy: note.updatedBy,
				createdAt: note.createdAt,
				updatedAt: note.updatedAt,
				outgoing,
				backlinks,
				workspaceId: note.workspaceId,
				thingId: note.thingId,
			};
		};

		const resolveNoteRef = async (
			caller: VaultCaller,
			ref: { id?: string; space?: string; path?: string },
			ctx: RoamContext,
		) => {
			const access = new AccessChecker(caller, runtimeReg.value, ctx);
			const snap = await getSnapshot(caller, access, ctx);

			let found: NoteRow | undefined;
			if (ref.id) {
				found = snap.notesById.get(ref.id);
			} else if (ref.path) {
				const normPath = normalizeNotePath(ref.path);
				const normLower = normPath.toLowerCase();
				if (ref.space !== undefined) {
					const scope = resolveSpaceFilter(ref.space, caller, snap.workspaces);
					found = snap.notes.find(
						(n) =>
							(scope.kind === "all" || scope.spaces.has(n.space)) &&
							n.path.toLowerCase() === normLower,
					);
				} else {
					found = snap.notes.find((n) => n.path.toLowerCase() === normLower);
					if (!found) {
						ensureOxideSynced(snap);
						const res = oxideIndex.resolveTarget({
							sourceSpace: "",
							sourcePath: "",
							targetRaw: ref.path,
							kind: "wikilink",
							scope: UNRESTRICTED_SCOPE,
						});
						if (res.found) found = snap.notesById.get(res.note_id);
					}
				}
			}
			return { access, found, snap };
		};

		const service: VaultService = {
			followRevision(caller, ctx, notify) {
				const key = snapshotKey(caller);
				const invalidate = () => {
					// Keep unchanged parses for discovery, never for a cache hit.
					const cached = snapshots.get(key);
					if (cached) snapshots.set(key, { ...cached, fetchedAt: 0 });
					loading.delete(key);
					notify();
				};
				return followDocuments(
					ctx,
					callerKeyOf(toRoamCaller(caller)),
					invalidate,
					(viewer) => {
						const active = viewers.get(key) ?? new Set<DocumentWatches>();
						active.add(viewer);
						viewers.set(key, active);
						revisionListeners.add(notify);
						if (snapshots.has(key) || loading.has(key)) invalidate();
						return () => {
							revisionListeners.delete(notify);
							active.delete(viewer);
							if (!active.size) viewers.delete(key);
						};
					},
				);
			},

			async overview(caller, opts, ctx) {
				const access = new AccessChecker(caller, runtimeReg.value, ctx);
				const snap = await getSnapshot(
					caller,
					access,
					ctx,
					Boolean(opts.refresh),
				);

				const scope = resolveSpaceFilter(opts.space, caller, snap.workspaces);
				await ensureFilteredSpaceAccessible(scope, opts.space, snap, access);

				const includeConnected =
					opts.includeConnected ??
					(scope.kind === "filtered" ? !scope.strict : true);
				const { notes: slicedNotes } = selectSpaceSlice(
					snap.notes,
					snap.links,
					scope.kind === "filtered" ? scope.spaces : undefined,
					includeConnected,
				);

				const spaceCounts = new Map<string, number>();
				for (const ws of snap.workspaces) {
					spaceCounts.set(ws.space, 0);
				}
				for (const note of snap.notes) {
					spaceCounts.set(note.space, (spaceCounts.get(note.space) ?? 0) + 1);
				}
				const spaces: SpaceInfo[] = [...spaceCounts.entries()]
					.map(([id, noteCount]) => {
						const ws = snap.workspaceMap.get(id);
						return {
							id,
							name: ws?.name ?? (id || "Global"),
							kind: ws?.kind ?? (id ? "other" : "global"),
							noteCount,
							...(ws?.parentSpace ? { parentId: ws.parentSpace } : {}),
						};
					})
					.sort((a, b) => {
						if (a.id === "") return -1;
						if (b.id === "") return 1;
						return b.noteCount - a.noteCount || a.name.localeCompare(b.name);
					});

				const topics: Record<string, string> = {};
				const tagCounts = new Map<string, number>();
				const typeCounts = new Map<string, number>();
				for (const note of slicedNotes) {
					const topic = snap.topics.get(note.id);
					if (topic) topics[note.id] = topic;
					const meta = snap.decodedMeta.get(note.id) ?? decodeNoteMeta(note);
					for (const tag of meta.tags) {
						tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
					}
					if (note.noteType) {
						typeCounts.set(
							note.noteType,
							(typeCounts.get(note.noteType) ?? 0) + 1,
						);
					}
				}

				return {
					notes: slicedNotes.map((n) => toSummary(n, snap)),
					...(caller.kind === "person" ? { topics } : {}),
					spaces,
					tags: [...tagCounts.entries()]
						.map(([tag, count]) => ({ tag, count }))
						.sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)),
					types: [...typeCounts.entries()]
						.map(([noteType, count]) => ({ noteType, count }))
						.sort(
							(a, b) =>
								b.count - a.count || a.noteType.localeCompare(b.noteType),
						),
				};
			},

			async getNote(caller, ref, ctx) {
				const { found, snap } = await resolveNoteRef(caller, ref, ctx);
				if (!found) throw invalid("args", "Note not found");
				return hydrateDetail(found, snap);
			},

			async getNoteByPath(caller, space, path, ctx) {
				const { found, snap } = await resolveNoteRef(
					caller,
					{ ...(space !== undefined ? { space } : {}), path },
					ctx,
				);
				if (!found) return null;
				return hydrateDetail(found, snap);
			},

			async saveNote(caller, input, ctx) {
				const access = new AccessChecker(caller, runtimeReg.value, ctx);
				const snap = await getSnapshot(caller, access, ctx);
				const scope = resolveSpaceFilter(input.space, caller, snap.workspaces);
				await ensureFilteredSpaceAccessible(scope, input.space, snap, access);
				const space = scope.kind === "filtered" ? scope.primary : "";
				const byteLen = Buffer.byteLength(input.content, "utf8");
				if (byteLen > MAX_NOTE_BYTES) {
					throw invalid("args", `Note exceeds ${MAX_NOTE_BYTES} bytes`);
				}

				let content = input.content;
				let saved: NoteRow;
				if (input.id) {
					const existing = snap.notesById.get(input.id);
					if (!existing) {
						throw invalid("args", "Note no longer exists");
					}
					if (input.pinned !== undefined && input.pinned !== existing.pinned) {
						content = updateFrontmatter(content, {
							pinned: input.pinned ? "true" : null,
						});
					}
					saved = await writeDocumentNote(
						runtimeReg.value,
						access,
						existing,
						content,
						ctx,
					);
				} else {
					const targetPath = normalizeNotePath(input.path);
					const spKey = spacePathKey(space, targetPath);
					const existingByPath = snap.notes.find((n) => n.spacePath === spKey);
					if (
						input.pinned !== undefined &&
						input.pinned !== (existingByPath?.pinned ?? false)
					) {
						content = updateFrontmatter(content, {
							pinned: input.pinned ? "true" : null,
						});
					}
					if (existingByPath) {
						if (input.createOnly) {
							throw invalid("args", `A note already exists at ${targetPath}`);
						}
						saved = await writeDocumentNote(
							runtimeReg.value,
							access,
							existingByPath,
							content,
							ctx,
						);
					} else {
						const piId =
							(snap.piId as (typeof snap.workspaces)[number]["workspaceId"]) ||
							(await getPiWorkspaceId(runtimeReg.value, ctx));
						const wsId = resolveWorkspaceId(space, piId);
						saved = await createDocumentNote(
							runtimeReg.value,
							access,
							wsId,
							space,
							targetPath,
							content,
							ctx,
						);
					}
				}

				invalidateAll();
				const freshSnap = await getSnapshot(caller, access, ctx, true);
				const hydrated = freshSnap.notesById.get(saved.id) ?? saved;
				return hydrateDetail(hydrated, freshSnap);
			},

			async togglePin(caller, id, pinned, ctx) {
				const { access, found } = await resolveNoteRef(caller, { id }, ctx);
				if (!found) throw invalid("args", "Note not found");
				const currentMarkdown = await readDocumentMarkdown(
					runtimeReg.value,
					access,
					found,
					ctx,
				);
				const nextContent = updateFrontmatter(currentMarkdown, {
					pinned: pinned ? "true" : null,
				});
				await writeDocumentNote(
					runtimeReg.value,
					access,
					found,
					nextContent,
					ctx,
				);
				invalidateAll();
				const freshSnap = await getSnapshot(caller, access, ctx, true);
				const updated = freshSnap.notesById.get(id);
				if (!updated) throw invalid("args", "Note not found");
				return toSummary(updated, freshSnap);
			},

			async openDaily(caller, opts, ctx) {
				const access = new AccessChecker(caller, runtimeReg.value, ctx);
				const snap = await getSnapshot(caller, access, ctx);
				const scope = resolveSpaceFilter(opts.space, caller, snap.workspaces);
				await ensureFilteredSpaceAccessible(scope, opts.space, snap, access);
				const space = scope.kind === "filtered" ? scope.primary : "";
				const folder = opts.folder?.trim()
					? normalizeDailyFolder(opts.folder)
					: await readDailyFolderForSpace(runtimeReg.value, access, space, ctx);
				const resolved = oxideResolveDaily(
					todayIsoLocal(),
					opts.date ?? "",
					folder,
				);
				if (!resolved.ok) {
					throw invalid(
						"args",
						'Unrecognized daily date. Use YYYY-MM-DD or a phrase like "today", "tomorrow", "next friday", or "in 3 days".',
					);
				}
				const key = spacePathKey(space, normalizeNotePath(resolved.path));
				const existing = snap.notes.find((note) => note.spacePath === key);
				if (existing) {
					if (opts.append?.trim()) {
						const currentMarkdown = await readDocumentMarkdown(
							runtimeReg.value,
							access,
							existing,
							ctx,
						);
						const sep =
							currentMarkdown && !currentMarkdown.endsWith("\n") ? "\n" : "";
						await writeDocumentNote(
							runtimeReg.value,
							access,
							existing,
							`${currentMarkdown}${sep}${opts.append}`,
							ctx,
						);
						invalidateAll();
						const freshSnap = await getSnapshot(caller, access, ctx, true);
						const hydrated = freshSnap.notesById.get(existing.id);
						if (!hydrated) throw invalid("args", "Note not found");
						return hydrateDetail(hydrated, freshSnap);
					}
					return hydrateDetail(existing, snap);
				}
				const initial = defaultDailyTemplate(resolved.date);
				const content = opts.append?.trim()
					? `${initial.trimEnd()}\n${opts.append.trim()}\n`
					: initial;
				return service.saveNote(
					caller,
					{ space, path: resolved.path, content },
					ctx,
				);
			},

			async search(caller, opts, ctx) {
				const access = new AccessChecker(caller, runtimeReg.value, ctx);
				const snap = await getSnapshot(caller, access, ctx);
				const scope = resolveSpaceFilter(opts.space, caller, snap.workspaces);
				await ensureFilteredSpaceAccessible(scope, opts.space, snap, access);
				const includeConnected =
					opts.includeConnected ??
					(scope.kind === "filtered" ? !scope.strict : true);

				ensureOxideSynced(snap);
				let hits;
				if (scope.kind === "all") {
					hits = oxideIndex.search({
						query: opts.query,
						hasSpaceFilter: false,
						spaceFilter: "",
						includeConnected,
						tagFilter: opts.tag ?? "",
						typeFilter: opts.noteType ?? "",
						limit: opts.limit ?? 30,
						scope: UNRESTRICTED_SCOPE,
					});
				} else if (!includeConnected) {
					hits = oxideIndex.search({
						query: opts.query,
						hasSpaceFilter: false,
						spaceFilter: "",
						includeConnected: false,
						tagFilter: opts.tag ?? "",
						typeFilter: opts.noteType ?? "",
						limit: opts.limit ?? 30,
						scope: restrictedScope(scope.spaces),
					});
				} else if (scope.spaces.size === 1) {
					hits = oxideIndex.search({
						query: opts.query,
						hasSpaceFilter: true,
						spaceFilter: scope.primary,
						includeConnected: true,
						tagFilter: opts.tag ?? "",
						typeFilter: opts.noteType ?? "",
						limit: opts.limit ?? 30,
						scope: UNRESTRICTED_SCOPE,
					});
				} else {
					const slice = selectSpaceSlice(
						snap.notes,
						snap.links,
						scope.spaces,
						true,
					);
					const sliceIds = new Set(slice.notes.map((n) => n.id));
					const allowedSpaces = new Set(slice.notes.map((n) => n.space));
					// The index filters whole spaces. Reserve a slot for every unrelated
					// note that could outrank a match in the connected slice.
					const limit = opts.limit ?? 30;
					let candidates = limit;
					for (const note of snap.notes) {
						if (allowedSpaces.has(note.space) && !sliceIds.has(note.id))
							candidates++;
					}
					hits = oxideIndex
						.search({
							query: opts.query,
							hasSpaceFilter: false,
							spaceFilter: "",
							includeConnected: false,
							tagFilter: opts.tag ?? "",
							typeFilter: opts.noteType ?? "",
							limit: candidates,
							scope: restrictedScope(allowedSpaces),
						})
						.filter((h) => sliceIds.has(h.note_id))
						.slice(0, limit);
				}
				const scored: SearchHit[] = [];
				for (const hit of hits) {
					const note = snap.notesById.get(hit.note_id);
					if (!note) continue;
					scored.push({
						note: toSummary(note, snap),
						excerpt: hit.excerpt,
						score: hit.score,
					});
				}
				scored.sort(
					(a, b) =>
						b.score - a.score ||
						Number(b.note.updatedAt) - Number(a.note.updatedAt),
				);
				return scored;
			},

			async graph(caller, opts, ctx) {
				const access = new AccessChecker(caller, runtimeReg.value, ctx);
				const snap = await getSnapshot(caller, access, ctx);
				const scope = resolveSpaceFilter(opts.space, caller, snap.workspaces);
				await ensureFilteredSpaceAccessible(scope, opts.space, snap, access);
				const includeConnected =
					opts.includeConnected ??
					(scope.kind === "filtered" ? !scope.strict : true);

				ensureOxideSynced(snap);
				if (opts.centerNoteId || scope.kind === "all") {
					return mapOxideGraphOut(
						oxideIndex.buildGraph({
							hasSpaceFilter: false,
							spaceFilter: "",
							includeConnected,
							centerNoteId: opts.centerNoteId ?? "",
							depth: opts.depth ?? 1,
							includeGhosts: opts.includeGhosts ?? true,
							includeOrphans: opts.includeOrphans ?? true,
							tagFilter: opts.tag ?? "",
							typeFilter: opts.noteType ?? "",
							scope: UNRESTRICTED_SCOPE,
						}),
					);
				}

				if (!includeConnected) {
					return mapOxideGraphOut(
						oxideIndex.buildGraph({
							hasSpaceFilter: false,
							spaceFilter: "",
							includeConnected: false,
							centerNoteId: "",
							depth: opts.depth ?? 1,
							includeGhosts: opts.includeGhosts ?? true,
							includeOrphans: opts.includeOrphans ?? true,
							tagFilter: opts.tag ?? "",
							typeFilter: opts.noteType ?? "",
							scope: restrictedScope(scope.spaces),
						}),
					);
				}

				if (scope.spaces.size === 1) {
					return mapOxideGraphOut(
						oxideIndex.buildGraph({
							hasSpaceFilter: true,
							spaceFilter: scope.primary,
							includeConnected: true,
							centerNoteId: "",
							depth: opts.depth ?? 1,
							includeGhosts: opts.includeGhosts ?? true,
							includeOrphans: opts.includeOrphans ?? true,
							tagFilter: opts.tag ?? "",
							typeFilter: opts.noteType ?? "",
							scope: UNRESTRICTED_SCOPE,
						}),
					);
				}

				const slice = selectSpaceSlice(
					snap.notes,
					snap.links,
					scope.spaces,
					true,
				);
				const sliceIds = new Set(slice.notes.map((n) => n.id));
				const allowedSpaces = new Set(slice.notes.map((n) => n.space));
				const full = mapOxideGraphOut(
					oxideIndex.buildGraph({
						hasSpaceFilter: false,
						spaceFilter: "",
						includeConnected: false,
						centerNoteId: "",
						depth: opts.depth ?? 1,
						includeGhosts: opts.includeGhosts ?? true,
						includeOrphans: opts.includeOrphans ?? true,
						tagFilter: opts.tag ?? "",
						typeFilter: opts.noteType ?? "",
						scope: restrictedScope(allowedSpaces),
					}),
				);
				const keptRealIds = new Set(
					full.nodes
						.filter((n) => !n.ghost && sliceIds.has(n.id))
						.map((n) => n.id),
				);
				const connectedGhostIds = new Set<string>();
				for (const e of full.edges) {
					if (keptRealIds.has(e.source)) connectedGhostIds.add(e.target);
					if (keptRealIds.has(e.target)) connectedGhostIds.add(e.source);
				}
				const nodes = full.nodes
					.filter((n) =>
						n.ghost ? connectedGhostIds.has(n.id) : keptRealIds.has(n.id),
					)
					.map((n) => ({ ...n, inFocus: n.ghost || slice.focusIds.has(n.id) }));
				const nodeIds = new Set(nodes.map((n) => n.id));
				const edges = full.edges.filter(
					(e) => nodeIds.has(e.source) && nodeIds.has(e.target),
				);
				const realNodes = nodes.filter((n) => !n.ghost);
				return {
					nodes,
					edges,
					stats: {
						notes: realNodes.length,
						ghosts: nodes.length - realNodes.length,
						links: edges.length,
						spaces: new Set(realNodes.map((n) => n.space)).size,
					},
				};
			},

			async resolveTarget(caller, opts, ctx) {
				const access = new AccessChecker(caller, runtimeReg.value, ctx);
				const snap = await getSnapshot(caller, access, ctx);
				const scope = resolveSpaceFilter(opts.space, caller, snap.workspaces);
				const fromNote = opts.fromNoteId
					? snap.notesById.get(opts.fromNoteId)
					: undefined;
				const baseSpace =
					fromNote?.space ?? (scope.kind === "filtered" ? scope.primary : "");
				const basePath = fromNote?.path ?? "";
				ensureOxideSynced(snap);
				const res = oxideIndex.resolveTarget({
					sourceSpace: baseSpace,
					sourcePath: basePath,
					targetRaw: opts.targetRaw,
					kind: "wikilink",
					scope:
						scope.kind === "filtered" && scope.strict
							? restrictedScope(scope.spaces)
							: UNRESTRICTED_SCOPE,
				});
				const found = res.found ? snap.notesById.get(res.note_id) : undefined;
				return {
					note: found ? toSummary(found, snap) : null,
					suggestedPath: normalizeNotePath(res.suggested_path),
					suggestedSpace: baseSpace,
				};
			},

			async diagnose(caller, opts, ctx) {
				const access = new AccessChecker(caller, runtimeReg.value, ctx);
				const snap = await getSnapshot(caller, access, ctx);
				const scope = opts.noteId
					? ({ kind: "all" } as const)
					: resolveSpaceFilter(opts.space, caller, snap.workspaces);
				await ensureFilteredSpaceAccessible(scope, opts.space, snap, access);
				ensureOxideSynced(snap);
				const items = oxideIndex.diagnose({
					noteId: opts.noteId ?? "",
					scope:
						scope.kind === "filtered"
							? restrictedScope(scope.spaces)
							: UNRESTRICTED_SCOPE,
				});
				return items.map((d) => ({
					noteId: d.note_id,
					notePath: d.note_path,
					noteTitle: d.note_title,
					line: d.line,
					kind: d.kind,
					targetRaw: d.target_raw,
					targetNoteId: d.target_note_id,
					message: d.message,
					usageCount: d.usage_count,
				}));
			},

			async unlinkedMentions(caller, noteId, ctx) {
				const access = new AccessChecker(caller, runtimeReg.value, ctx);
				const snap = await getSnapshot(caller, access, ctx);
				if (!snap.notesById.has(noteId)) return [];
				ensureOxideSynced(snap);
				return oxideIndex
					.unlinkedMentions(noteId, UNRESTRICTED_SCOPE)
					.map((m) => ({
						sourceId: m.source_id,
						sourceSpace: m.source_space,
						sourceSpaceName: m.source_space_name,
						sourcePath: m.source_path,
						sourceTitle: m.source_title,
						line: m.line,
						matchedText: m.matched_text,
						context: m.context,
					}));
			},

			async linkMention(caller, opts, ctx) {
				const access = new AccessChecker(caller, runtimeReg.value, ctx);
				const snap = await getSnapshot(caller, access, ctx);
				const source = snap.notesById.get(opts.sourceNoteId);
				const target = snap.notesById.get(opts.targetNoteId);
				if (!source || !target) throw invalid("args", "Note not found");

				const currentMarkdown = await readDocumentMarkdown(
					runtimeReg.value,
					access,
					source,
					ctx,
				);
				ensureOxideSynced(snap);
				const targetRef = resolveUnambiguousMentionTarget(
					oxideIndex,
					source,
					target,
					UNRESTRICTED_SCOPE,
				);
				if (!targetRef) {
					throw invalid(
						"args",
						`No unambiguous wikilink resolves to "${target.path}" from "${source.path}"`,
					);
				}

				const res = oxideLinkMention(
					currentMarkdown,
					opts.line,
					opts.matchedText,
					targetRef,
				);
				if (!res.linked) return false;
				await writeDocumentNote(
					runtimeReg.value,
					access,
					source,
					res.text,
					ctx,
				);
				invalidateAll();
				return true;
			},

			async complete(caller, opts, ctx) {
				const access = new AccessChecker(caller, runtimeReg.value, ctx);
				const snap = await getSnapshot(caller, access, ctx);
				const fromNote = opts.fromNoteId
					? snap.notesById.get(opts.fromNoteId)
					: undefined;
				const scope = resolveSpaceFilter(opts.space, caller, snap.workspaces);
				await ensureFilteredSpaceAccessible(scope, opts.space, snap, access);
				const sourceSpace =
					fromNote?.space ?? (scope.kind === "filtered" ? scope.primary : "");
				const dailyFolder = opts.dailyFolder?.trim()
					? normalizeDailyFolder(opts.dailyFolder)
					: await readDailyFolderForSpace(
							runtimeReg.value,
							access,
							sourceSpace,
							ctx,
						);
				ensureOxideSynced(snap);
				return oxideIndex
					.complete({
						query: opts.query,
						mode: opts.mode ?? "link",
						fromNoteId: opts.fromNoteId ?? "",
						sourceSpace,
						today: todayIsoLocal(),
						dailyFolder,
						scope:
							scope.kind === "filtered" && scope.strict
								? restrictedScope(scope.spaces)
								: UNRESTRICTED_SCOPE,
					})
					.map((item) => ({
						kind: item.kind,
						label: item.label,
						insertText: item.insert_text,
						detail: item.detail,
						noteId: item.note_id,
						spaceName: item.space_name,
						score: item.score,
					}));
			},

			async embed(caller, opts, ctx) {
				const access = new AccessChecker(caller, runtimeReg.value, ctx);
				const snap = await getSnapshot(caller, access, ctx);
				const fromNote = opts.fromNoteId
					? snap.notesById.get(opts.fromNoteId)
					: undefined;
				const scope = resolveSpaceFilter(opts.space, caller, snap.workspaces);
				await ensureFilteredSpaceAccessible(scope, opts.space, snap, access);
				const baseSpace =
					fromNote?.space ?? (scope.kind === "filtered" ? scope.primary : "");
				const basePath = fromNote?.path ?? "";
				const sub = opts.subpath ?? "";
				const subKind =
					opts.subpathKind ??
					(sub.startsWith("^") ? "block" : sub ? "heading" : "none");
				const cleanSub =
					subKind === "block" && sub.startsWith("^") ? sub.slice(1) : sub;
				ensureOxideSynced(snap);
				const extracted = oxideIndex.extractEmbed({
					fromNoteId: opts.fromNoteId ?? "",
					sourceSpace: baseSpace,
					sourcePath: basePath,
					targetRaw: opts.targetRaw,
					subpath: cleanSub,
					subpathKind: subKind,
					scope:
						scope.kind === "filtered" && scope.strict
							? restrictedScope(scope.spaces)
							: UNRESTRICTED_SCOPE,
				});
				return {
					found: extracted.found,
					noteId: extracted.note_id || null,
					title: extracted.title,
					path: extracted.path || null,
					spaceName: extracted.space_name || null,
					markdown: extracted.markdown,
				};
			},
		};

		self.onLive(async () => {
			deps.onReady(service);
		});

		return { revision: revisionOut };
	});
}
