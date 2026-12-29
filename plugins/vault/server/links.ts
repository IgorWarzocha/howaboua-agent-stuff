// Thin server-side adapter between live Roam notes and the Blood-compiled Oxide WASM engine.
import {
	type EpochMs,
	invalid,
	type ThingId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { GraphData } from "../contract.ts";
import type {
	OxideGraphOut,
	OxideStoredLinkInput,
	OxideVaultNoteInput,
} from "../oxide/bridge.ts";
import { type VaultCaller, workspaceOfSession } from "./access.ts";

export type NoteRow = {
	readonly id: string;
	readonly space: string;
	readonly workspaceId: WorkspaceId;
	readonly thingId: ThingId;
	readonly path: string;
	readonly spacePath: string;
	readonly title: string;
	readonly description: string;
	readonly noteType: string;
	readonly tagsJson: string;
	readonly aliasesJson: string;
	readonly propertiesJson: string;
	readonly content: string;
	readonly pinned: boolean;
	readonly createdBy: string;
	readonly updatedBy: string;
	readonly createdAt: EpochMs;
	readonly updatedAt: EpochMs;
};

export type LinkRow = {
	readonly key: string;
	readonly sourceId: string;
	readonly targetRaw: string;
	readonly targetId: string;
	readonly targetLabel: string;
	readonly context: string;
};

export interface DecodedNoteMeta {
	readonly tags: string[];
	readonly aliases: string[];
	readonly properties: Record<string, string>;
}

function safeJson<T>(raw: string, fallback: T): T {
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

export function decodeNoteMeta(note: NoteRow): DecodedNoteMeta {
	return {
		tags: safeJson<string[]>(note.tagsJson, []),
		aliases: safeJson<string[]>(note.aliasesJson, []),
		properties: safeJson<Record<string, string>>(note.propertiesJson, {}),
	};
}

function toOxideNote(
	note: NoteRow,
	spaceNames?: ReadonlyMap<string, string>,
	meta?: DecodedNoteMeta,
): OxideVaultNoteInput {
	const decoded = meta ?? decodeNoteMeta(note);
	return {
		id: note.id,
		space: note.space,
		space_name: spaceNames?.get(note.space) ?? (note.space || "Global"),
		path: note.path,
		title: note.title,
		note_type: note.noteType,
		tags: decoded.tags,
		aliases: decoded.aliases,
		pinned: note.pinned,
		content: note.content,
	};
}

export function toOxideNotes(
	notes: readonly NoteRow[],
	spaceNames?: ReadonlyMap<string, string>,
	decodedMap?: ReadonlyMap<string, DecodedNoteMeta>,
): OxideVaultNoteInput[] {
	return notes.map((n) => toOxideNote(n, spaceNames, decodedMap?.get(n.id)));
}

export function toStoredLinks(
	links: readonly LinkRow[],
): OxideStoredLinkInput[] {
	return links.map((l) => ({
		source_id: l.sourceId,
		target_raw: l.targetRaw,
		target_id: l.targetId,
		target_label: l.targetLabel,
	}));
}

export function mapOxideGraphOut(out: OxideGraphOut): GraphData {
	return {
		nodes: out.nodes.map((n) => ({
			id: n.id,
			label: n.label,
			path: n.path,
			space: n.space,
			spaceName: n.space_name,
			noteType: n.note_type,
			tags: n.tags,
			degree: n.degree,
			pinned: n.pinned,
			ghost: n.ghost,
			inFocus: n.in_focus,
		})),
		edges: out.edges.map((e) => ({
			source: e.source,
			target: e.target,
			crossSpace: e.cross_space,
		})),
		stats: out.stats,
	};
}

export type ResolvedSpaceScope =
	| { readonly kind: "all" }
	| {
			readonly kind: "filtered";
			readonly primary: string;
			readonly spaces: ReadonlySet<string>;
			/** True for `"self"` and `"session"`: excludes outside notes unless caller passes `includeConnected: true`. */
			readonly strict: boolean;
	  };

interface WorkspaceNode {
	readonly space: string;
	readonly name: string;
	readonly kind: string;
	readonly parentSpace?: string;
}

/** Collects `rootSpace` and all descendant workspaces. Global (`""`) never expands into projects. */
function collectWorkspaceSubtree(
	rootSpace: string,
	workspaces: readonly Pick<WorkspaceNode, "space" | "parentSpace">[],
): Set<string> {
	const result = new Set<string>([rootSpace]);
	if (!rootSpace) return result;
	const childrenByParent = new Map<string, string[]>();
	for (const ws of workspaces) {
		if (!ws.parentSpace) continue;
		let list = childrenByParent.get(ws.parentSpace);
		if (!list) {
			list = [];
			childrenByParent.set(ws.parentSpace, list);
		}
		list.push(ws.space);
	}
	const queue = [rootSpace];
	while (queue.length > 0) {
		const cur = queue.shift()!;
		for (const child of childrenByParent.get(cur) ?? []) {
			if (result.has(child)) continue;
			result.add(child);
			queue.push(child);
		}
	}
	return result;
}

function hasAncestorInSet(
	ws: WorkspaceNode,
	matchSet: ReadonlySet<string>,
	bySpace: ReadonlyMap<string, WorkspaceNode>,
): boolean {
	let parent = ws.parentSpace;
	const seen = new Set<string>([ws.space]);
	while (parent && !seen.has(parent)) {
		if (matchSet.has(parent)) return true;
		seen.add(parent);
		parent = bySpace.get(parent)?.parentSpace;
	}
	return false;
}

/**
 * Resolves a caller's `space` argument:
 * - `undefined` / `"all"` -> all readable spaces
 * - `""` / `"global"` -> Global root only
 * - `"session"` -> caller's exact session workspace (strict)
 * - `"self"` / `"here"` -> caller's nearest project ancestor (or parent) + full descendant subtree (`"self"` is strict)
 * - exact workspace ID or case-insensitive Place name -> that Place's subtree
 */
export function resolveSpaceFilter(
	raw: string | undefined,
	caller: VaultCaller,
	workspaces: readonly WorkspaceNode[],
): ResolvedSpaceScope {
	if (raw === undefined) return { kind: "all" };
	const trimmed = raw.trim();
	const lower = trimmed.toLowerCase();
	if (lower === "all") return { kind: "all" };
	if (!trimmed || lower === "global") {
		return {
			kind: "filtered",
			primary: "",
			spaces: new Set([""]),
			strict: false,
		};
	}

	const bySpace = new Map(workspaces.map((ws) => [ws.space, ws]));

	if (lower === "session") {
		if (caller.kind === "session") {
			const sid = workspaceOfSession(caller.session);
			return {
				kind: "filtered",
				primary: sid,
				spaces: new Set([sid]),
				strict: true,
			};
		}
		return {
			kind: "filtered",
			primary: "",
			spaces: new Set([""]),
			strict: false,
		};
	}

	if (lower === "self" || lower === "here") {
		const strict = lower === "self";
		if (caller.kind === "session") {
			const sid = workspaceOfSession(caller.session);
			let cursor = bySpace.get(sid);
			let projectRoot: string | undefined;
			const seen = new Set<string>();
			while (cursor && !seen.has(cursor.space)) {
				seen.add(cursor.space);
				if (cursor.kind === "project") {
					projectRoot = cursor.space;
					break;
				}
				cursor = cursor.parentSpace
					? bySpace.get(cursor.parentSpace)
					: undefined;
			}
			const rootSpace = projectRoot ?? bySpace.get(sid)?.parentSpace ?? sid;
			const spaces = collectWorkspaceSubtree(rootSpace, workspaces);
			spaces.add(sid);
			return { kind: "filtered", primary: rootSpace, spaces, strict };
		}
		return {
			kind: "filtered",
			primary: "",
			spaces: new Set([""]),
			strict: false,
		};
	}

	if (bySpace.has(trimmed)) {
		return {
			kind: "filtered",
			primary: trimmed,
			spaces: collectWorkspaceSubtree(trimmed, workspaces),
			strict: false,
		};
	}

	const matches = workspaces.filter(
		(ws) => ws.name.trim().toLowerCase() === lower,
	);
	if (matches.length === 1) {
		const hit = matches[0]!;
		return {
			kind: "filtered",
			primary: hit.space,
			spaces: collectWorkspaceSubtree(hit.space, workspaces),
			strict: false,
		};
	}
	if (matches.length > 1) {
		const matchIds = new Set(matches.map((m) => m.space));
		const roots = matches.filter(
			(m) => !hasAncestorInSet(m, matchIds, bySpace),
		);
		if (roots.length === 1) {
			const root = roots[0]!;
			return {
				kind: "filtered",
				primary: root.space,
				spaces: collectWorkspaceSubtree(root.space, workspaces),
				strict: false,
			};
		}
		const choices = roots
			.map((r) => `${r.name} (${r.space || "global"})`)
			.join(", ");
		throw invalid(
			"args",
			`Multiple spaces named "${trimmed}": ${choices}. Pass a specific space ID.`,
		);
	}

	return {
		kind: "filtered",
		primary: trimmed,
		spaces: new Set([trimmed]),
		strict: false,
	};
}

/**
 * Given a readable set of notes and links, select the slice for a set of focus spaces.
 * If `focusSpaces` is undefined, all readable notes are in focus (the overarching vault).
 * If `focusSpaces` is provided and `includeConnected` is true, returns notes in `focusSpaces`
 * (marked inFocus) plus any readable 1-hop linked neighbors across other spaces.
 */
export function selectSpaceSlice(
	readableNotes: readonly NoteRow[],
	links: readonly LinkRow[],
	focusSpaces?: ReadonlySet<string>,
	includeConnected = true,
): { readonly notes: NoteRow[]; readonly focusIds: Set<string> } {
	if (focusSpaces === undefined) {
		const focusIds = new Set(readableNotes.map((n) => n.id));
		return { notes: [...readableNotes], focusIds };
	}

	const byId = new Map(readableNotes.map((n) => [n.id, n]));
	const focusIds = new Set(
		readableNotes.filter((n) => focusSpaces.has(n.space)).map((n) => n.id),
	);
	if (!includeConnected) {
		return {
			notes: readableNotes.filter((n) => focusIds.has(n.id)),
			focusIds,
		};
	}

	const includedIds = new Set(focusIds);
	for (const link of links) {
		if (!link.targetId) continue;
		if (focusIds.has(link.sourceId) && byId.has(link.targetId)) {
			includedIds.add(link.targetId);
		}
		if (focusIds.has(link.targetId) && byId.has(link.sourceId)) {
			includedIds.add(link.sourceId);
		}
	}

	return {
		notes: readableNotes.filter((n) => includedIds.has(n.id)),
		focusIds,
	};
}
