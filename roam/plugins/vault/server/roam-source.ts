// Native Roam discovery & storage adapter for Workspaces and Roam Documents.
// Zero SQLite: every note lives natively in Roam as a pi.markdown-documents.document Thing.
import {
	type EpochMs,
	epochNow,
	invalid,
	NAME_MAX,
	type ThingId,
	ThingsList,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	DOCUMENT_BYTES_MAX,
	DocumentKind,
} from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	makeThing,
	type ServerRuntime,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { SpaceInfo } from "../contract.ts";
import { normalizeNotePath } from "../markdown.ts";
import { oxideParseNote } from "../oxide/bridge.ts";
import type { RoamContext } from "../plugin.ts";
import type { AccessChecker } from "./access.ts";
import type { DocumentWatches } from "./document-watches.ts";
import { BoardKind } from "@earendil-works/pi-roam/v1/canvas";
import { readCanvasText } from "./canvas-text.ts";
import { placeContent, contentRow, type ContentItem } from "./content.ts";
import type { NoteRow } from "./links.ts";

const MAX_WORKSPACES = 300;
const MAX_WORKSPACE_DEPTH = 6;

export interface DiscoveredWorkspace {
	readonly space: string; // "" for Global (Pi root), else workspaceId
	readonly workspaceId: WorkspaceId;
	readonly name: string;
	readonly kind: SpaceInfo["kind"];
	readonly leaf: boolean;
	readonly parentSpace?: string;
	readonly items?: readonly ContentItem[];
	readonly sharedOnly?: boolean;
}

export interface DiscoveredSnapshot {
	readonly piId: WorkspaceId;
	readonly grantPlaces: ReadonlySet<WorkspaceId>;
	readonly workspaces: DiscoveredWorkspace[];
	readonly workspaceMap: Map<string, DiscoveredWorkspace>;
	readonly notes: NoteRow[];
}

interface ParsedMeta {
	readonly title: string;
	readonly description: string;
	readonly noteType: string;
	readonly tagsJson: string;
	readonly aliasesJson: string;
	readonly propertiesJson: string;
	readonly pinned: boolean;
}

function docNoteId(thingId: ThingId): string {
	return `doc:${thingId}`;
}

export function spacePathKey(space: string, path: string): string {
	return `${space}\t${path.toLowerCase()}`;
}

function parseNoteMeta(path: string, content: string): ParsedMeta {
	const parsed = oxideParseNote(path, content);
	const propsObj: Record<string, string> = {};
	for (const p of parsed.properties) {
		propsObj[p.key] = p.value;
	}
	const pinnedRaw = (propsObj["pinned"] ?? "").trim().toLowerCase();
	const pinned =
		pinnedRaw === "true" || pinnedRaw === "yes" || pinnedRaw === "1";
	return {
		title: parsed.title,
		description: parsed.description,
		noteType: parsed.note_type,
		tagsJson: JSON.stringify(parsed.tags),
		aliasesJson: JSON.stringify(parsed.aliases),
		propertiesJson: JSON.stringify(propsObj),
		pinned,
	};
}

function documentNameFromPath(normalizedPath: string): string {
	const stem = normalizedPath.slice(0, -".md".length).trim();
	// Discovery normalizes the native name again. Keep .md if dropping it
	// would also strip a suffix from the stem (for example, reference.txt.md).
	const name =
		normalizeNotePath(stem) === normalizedPath ? stem : normalizedPath;
	if ([...name].length > NAME_MAX) {
		throw invalid(
			"args",
			`Shorten the note path to ${NAME_MAX} characters or fewer, including folders${name === stem ? " but not the file extension" : " and the final .md"}.`,
		);
	}
	return name;
}

function workspaceKindToSpaceKind(kindName: string): SpaceInfo["kind"] {
	if (kindName === SessionWorkspace.name) return "session";
	if (kindName === Project.name) return "project";
	return "other";
}

export function resolveWorkspaceId(
	space: string,
	piId: WorkspaceId,
): WorkspaceId {
	return space ? (space as WorkspaceId) : piId;
}

async function discoverWorkspaces(
	runtime: ServerRuntime,
	access: AccessChecker,
	ctx: RoamContext,
	watches?: ReadonlySet<DocumentWatches>,
): Promise<Pick<DiscoveredSnapshot, "piId" | "workspaces" | "grantPlaces">> {
	return runtime.host.root(async (root) => {
		const things = await root.get(Things, {});
		const piId = await things.pi({}, root);
		const visited = new Set<string>([piId]);
		const grantPlaces = new Set<WorkspaceId>();
		const kinds = new Set(
			access.caller.kind === "person"
				? access.caller.contentKinds.split(",")
				: [],
		);
		const grantsAt = async (workspace: WorkspaceId) => {
			if (access.caller.kind !== "person") return undefined;
			grantPlaces.add(workspace);
			if (watches)
				for (const viewer of watches) await viewer.beforeGrants(workspace);
			return placeContent(root, access, workspace, kinds);
		};
		const global = await grantsAt(piId);
		const workspaces: DiscoveredWorkspace[] = [
			{
				space: "",
				workspaceId: piId,
				name: "Global",
				...(global ? { items: global.items } : {}),
				kind: "global",
				leaf: false,
			},
		];

		const queue: { id: WorkspaceId; space: string; depth: number }[] = [
			{ id: piId, space: "", depth: 0 },
		];

		while (queue.length > 0 && workspaces.length < MAX_WORKSPACES) {
			const current = queue.shift()!;
			if (current.depth >= MAX_WORKSPACE_DEPTH) continue;
			if (
				watches &&
				(current.space
					? await access.canReadSpace(current.space)
					: global?.readable !== false)
			) {
				for (const viewer of watches) await viewer.beforeChildren(current.id);
			}
			let childRows: {
				workspace: WorkspaceId;
				kind: string;
				name: string;
				leaf: boolean;
			}[] = [];
			try {
				const wsHeld = await root.get(Workspace, { workspace: current.id });
				const watch = await wsHeld.children.watch(root);
				try {
					childRows = watch.value.rows.map((r) => ({
						workspace: r.workspace,
						kind: r.kind,
						name: r.name,
						leaf: r.leaf,
					}));
				} finally {
					await watch.stop();
				}
			} catch {
				continue;
			}

			for (const child of childRows) {
				if (visited.has(child.workspace)) continue;
				visited.add(child.workspace);
				const grants = await grantsAt(child.workspace);
				const readable =
					grants?.readable ?? (await access.canReadSpace(child.workspace));
				if (readable) {
					workspaces.push({
						space: child.workspace,
						workspaceId: child.workspace,
						name: child.name || child.workspace,
						kind: workspaceKindToSpaceKind(child.kind),
						leaf: child.leaf,
						...(grants ? { items: grants.items } : {}),
						...(current.space &&
						workspaces.some(
							(ws) => ws.space === current.space && !ws.sharedOnly,
						)
							? { parentSpace: current.space }
							: {}),
					});
				} else if (grants?.items.length) {
					workspaces.push({
						workspaceId: child.workspace,
						space: child.workspace,
						name: "Shared with me",
						kind: "other",
						leaf: true,
						sharedOnly: true,
						items: grants.items,
					});
				}
				if (!child.leaf && workspaces.length < MAX_WORKSPACES) {
					queue.push({
						id: child.workspace,
						space: child.workspace,
						depth: current.depth + 1,
					});
				}
			}
		}

		return { piId, workspaces, grantPlaces };
	}, ctx);
}

async function discoverDocumentsInWorkspace(
	runtime: ServerRuntime,
	access: AccessChecker,
	ws: DiscoveredWorkspace,
	ctx: RoamContext,
	previous: ReadonlyMap<string, NoteRow> | undefined,
	watches: ReadonlySet<DocumentWatches> | undefined,
): Promise<NoteRow[]> {
	const content: NoteRow[] = [];
	const rawDocs = await runtime.host
		.root(async (root) => {
			let rows = ws.items;
			if (!rows) {
				const listed = await root.get(ThingsList, {
					workspace: ws.workspaceId,
					kind: DocumentKind.name,
					from: "",
				});
				const watch = await listed.list.watch(root);

				try {
					rows = watch.value.rows
						.filter((r) => r.from === null && !r.hidden && r.available)
						.map((r) => ({
							thing: r.thing,
							name: r.name,
							kind: DocumentKind.name,
						}));
				} finally {
					await watch.stop();
				}
			}
			if (rows.length === 0) return [];

			const things = await root.get(Things, {});
			const factsList = await things
				.factsOf({ rows: rows.map((r) => r.thing) }, root)
				.catch(() => []);
			const touchedByThing = new Map<string, EpochMs>();
			for (const fact of factsList) {
				touchedByThing.set(fact.row, fact.touchedAt);
			}

			const out: {
				thing: ThingId;
				name: string;
				markdown: string;
				touchedAt: EpochMs;
			}[] = [];
			for (const row of rows) {
				if (!(await access.canReadThing(ws.workspaceId, row.thing))) continue;
				if (row.kind !== DocumentKind.name) {
					const touchedAt = touchedByThing.get(row.thing) ?? epochNow();
					let text = "";
					if (row.kind === BoardKind.name) {
						if (watches)
							for (const w of watches)
								await w.beforeCanvas(ws.workspaceId, row.thing);
						try {
							text = await readCanvasText(root, ws.workspaceId, row.thing);
						} catch {
							continue;
						}
					}
					const prior = previous?.get("thing:" + row.thing);
					const next = contentRow(
						row,
						ws.workspaceId,
						ws.space,
						text,
						touchedAt,
					);
					content.push(
						prior &&
							prior.workspaceId === ws.workspaceId &&
							prior.title === next.title &&
							prior.content === text &&
							prior.updatedAt === touchedAt
							? prior
							: next,
					);
					continue;
				}
				if (watches)
					for (const w of watches)
						await w.beforeRead(ws.workspaceId, row.thing);
				try {
					const docHeld = await root.get(DocumentKind.contract, {
						workspace: ws.workspaceId,
						thing: row.thing,
					});
					if (!docHeld.readText) continue;
					const { markdown } = await docHeld.readText({}, root);
					out.push({
						thing: row.thing,
						name: row.name,
						markdown,
						touchedAt: touchedByThing.get(row.thing) ?? epochNow(),
					});
				} catch {
					// Skip unreadable or transiently unavailable documents.
				}
			}
			return out;
		}, ctx)
		.catch(() => []);

	const usedPaths = new Set<string>();
	const notes: NoteRow[] = [];
	for (const doc of rawDocs) {
		let path = normalizeNotePath(doc.name || "Untitled");
		const keyLower = path.toLowerCase();
		if (usedPaths.has(keyLower)) {
			const suffix = doc.thing.slice(-6);
			const extMatch = /\.(?:markdown|md|txt)$/iu.exec(path);
			const ext = extMatch ? extMatch[0] : ".md";
			const stem = extMatch ? path.slice(0, -ext.length) : path;
			path = `${stem}-${suffix}${ext}`;
		}
		usedPaths.add(path.toLowerCase());

		const prior = previous?.get(docNoteId(doc.thing));
		if (
			prior &&
			prior.space === ws.space &&
			prior.workspaceId === ws.workspaceId &&
			prior.path === path &&
			prior.content === doc.markdown &&
			prior.updatedAt === doc.touchedAt
		) {
			notes.push(prior);
			continue;
		}
		const meta = parseNoteMeta(path, doc.markdown);
		notes.push({
			id: docNoteId(doc.thing),
			space: ws.space,
			workspaceId: ws.workspaceId,
			thingId: doc.thing,
			path,
			spacePath: spacePathKey(ws.space, path),
			title: meta.title,
			description: meta.description,
			noteType: meta.noteType,
			tagsJson: meta.tagsJson,
			aliasesJson: meta.aliasesJson,
			propertiesJson: meta.propertiesJson,
			content: doc.markdown,
			pinned: meta.pinned,
			createdBy: "Roam",
			updatedBy: "Roam",
			createdAt: doc.touchedAt,
			updatedAt: doc.touchedAt,
		});
	}
	return notes.concat(content);
}

export async function discoverSnapshot(
	runtime: ServerRuntime,
	access: AccessChecker,
	ctx: RoamContext,
	previous?: ReadonlyMap<string, NoteRow>,
	watches?: ReadonlySet<DocumentWatches>,
): Promise<DiscoveredSnapshot> {
	const { piId, workspaces, grantPlaces } = await discoverWorkspaces(
		runtime,
		access,
		ctx,
		watches,
	);
	const workspaceMap = new Map<string, DiscoveredWorkspace>();
	for (const ws of workspaces) workspaceMap.set(ws.space, ws);

	// Cap concurrency gently across workspaces.
	const notes: NoteRow[] = [];
	const BATCH = 6;
	for (let i = 0; i < workspaces.length; i += BATCH) {
		const slice = workspaces.slice(i, i + BATCH);
		const results = await Promise.all(
			slice.map((ws) =>
				discoverDocumentsInWorkspace(
					runtime,
					access,
					ws,
					ctx,
					previous,
					watches,
				),
			),
		);
		for (const docs of results) {
			notes.push(...docs);
		}
	}

	notes.sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt));

	return { piId, workspaces, workspaceMap, notes, grantPlaces };
}

export async function getPiWorkspaceId(
	runtime: ServerRuntime,
	ctx: RoamContext,
): Promise<WorkspaceId> {
	return runtime.host.root(async (root) => {
		const things = await root.get(Things, {});
		return things.pi({}, root);
	}, ctx);
}

export async function createDocumentNote(
	runtime: ServerRuntime,
	access: AccessChecker,
	workspaceId: WorkspaceId,
	space: string,
	path: string,
	content: string,
	ctx: RoamContext,
): Promise<NoteRow> {
	if (!(await access.canMakeInWorkspace(workspaceId))) {
		throw invalid(
			"args",
			"You do not have permission to create documents here",
		);
	}
	if (Buffer.byteLength(content, "utf8") > DOCUMENT_BYTES_MAX) {
		throw invalid("args", "Document exceeds the 2 MiB size limit");
	}
	const normPath = normalizeNotePath(path);
	const name = documentNameFromPath(normPath);
	const created = await runtime.host.root(async (root) => {
		const things = await root.get(Things, {});
		return makeThing(
			things,
			DocumentKind,
			{
				workspace: workspaceId,
				name,
				input: { markdown: content },
				by: access.sourceOfCaller(),
			},
			root,
		);
	}, ctx);

	const now = epochNow();
	const meta = parseNoteMeta(normPath, content);
	return {
		id: docNoteId(created.thing),
		space,
		workspaceId,
		thingId: created.thing,
		path: normPath,
		spacePath: spacePathKey(space, normPath),
		title: meta.title,
		description: meta.description,
		noteType: meta.noteType,
		tagsJson: meta.tagsJson,
		aliasesJson: meta.aliasesJson,
		propertiesJson: meta.propertiesJson,
		content,
		pinned: meta.pinned,
		createdBy: access.authorLabel(),
		updatedBy: access.authorLabel(),
		createdAt: now,
		updatedAt: now,
	};
}

export async function readDocumentMarkdown(
	runtime: ServerRuntime,
	access: AccessChecker,
	note: NoteRow,
	ctx: RoamContext,
): Promise<string> {
	if (
		!note.id.startsWith("doc:") ||
		!(await access.canReadThing(note.workspaceId, note.thingId))
	) {
		throw invalid("args", "You do not have access to this document");
	}
	return runtime.host.root(async (root) => {
		const docHeld = await root.get(DocumentKind.contract, {
			workspace: note.workspaceId,
			thing: note.thingId,
		});
		if (!docHeld.readText) {
			throw invalid("args", "Document cannot be read");
		}
		const { markdown } = await docHeld.readText({}, root);
		return markdown;
	}, ctx);
}

export async function writeDocumentNote(
	runtime: ServerRuntime,
	access: AccessChecker,
	note: NoteRow,
	content: string,
	ctx: RoamContext,
): Promise<NoteRow> {
	if (
		!note.id.startsWith("doc:") ||
		!(await access.canWriteThing(note.workspaceId, note.thingId))
	) {
		throw invalid("args", "You do not have permission to edit this document");
	}
	if (Buffer.byteLength(content, "utf8") > DOCUMENT_BYTES_MAX) {
		throw invalid("args", "Document exceeds the 2 MiB size limit");
	}
	await runtime.host.root(async (root) => {
		const docHeld = await root.get(DocumentKind.contract, {
			workspace: note.workspaceId,
			thing: note.thingId,
		});
		if (!docHeld.writeText) {
			throw invalid("args", "Document cannot be written");
		}
		await docHeld.writeText({ markdown: content }, root);
	}, ctx);
	const now = epochNow();
	const meta = parseNoteMeta(note.path, content);
	return {
		...note,
		title: meta.title,
		description: meta.description,
		noteType: meta.noteType,
		tagsJson: meta.tagsJson,
		aliasesJson: meta.aliasesJson,
		propertiesJson: meta.propertiesJson,
		content,
		pinned: meta.pinned,
		updatedBy: access.authorLabel(),
		updatedAt: now,
	};
}
