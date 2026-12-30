// Compact single-tool Vault surface with {} deferred discovery and switch gating.
// Covers graph/knowledge intelligence only; normal reading, writing, editing, and deleting
// live in Roam's native document tools.
import {
	agentTool,
	bool,
	int,
	obj,
	oneOf,
	opt,
	str,
	unknown,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	type CodeModeTool,
	defineTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	type DefaultWriteScope,
	MAX_NOTE_BYTES,
	MAX_NOTE_ID_LENGTH,
	VaultKind,
	type VaultSwitch,
	VaultWorkerApi,
} from "../contract.ts";
import { DESCRIPTION, formatDiscovery } from "./tool-copy.ts";

export const VAULT_TOOL = agentTool(VaultKind.name, "vault");

function topicCounts(topics: Record<string, string> = {}) {
	const groups = new Map<string, { topic: string; count: number }>();
	for (const topic of Object.values(topics)) {
		const key = topic.normalize("NFKC").toLowerCase();
		const group = groups.get(key);
		if (group) group.count++;
		else groups.set(key, { topic, count: 1 });
	}
	return [...groups.values()].sort(
		(a, b) => b.count - a.count || a.topic.localeCompare(b.topic),
	);
}

const VaultAction = oneOf(
	"list",
	"search",
	"graph",
	"diagnose",
	"unlinked_mentions",
	"link_mention",
	"complete",
	"embed",
	"daily",
);

const ACTION_SWITCH: Readonly<Record<string, VaultSwitch>> = {
	list: "read",
	search: "read",
	graph: "read",
	diagnose: "read",
	unlinked_mentions: "read",
	complete: "read",
	embed: "read",
	daily: "write",
	link_mention: "write",
};

function resolveSpaceArg(
	raw: string | undefined,
	mode: "read" | "write",
	hereWorkspace: () => WorkspaceId | undefined,
	defaultScope: DefaultWriteScope,
): string | undefined {
	const trimmed = raw?.trim();
	if (trimmed) {
		const lower = trimmed.toLowerCase();
		if (lower === "all") return undefined;
		if (lower === "global") return "";
		if (lower === "self" || lower === "session" || lower === "here") {
			return lower;
		}
		return trimmed;
	}
	if (mode === "read") {
		return hereWorkspace();
	}
	return defaultScope === "global" ? "" : (hereWorkspace() ?? "");
}

async function resolveNoteIdByPath<C>(
	api: {
		overview(
			args: { space?: string; includeConnected?: boolean },
			ctx: C,
		): Promise<{ notes: readonly { id: string; path: string }[] }>;
	},
	ctx: C,
	path: string,
	space: string | undefined,
): Promise<string | undefined> {
	const overview = await api.overview(
		{ ...(space !== undefined ? { space } : {}), includeConnected: false },
		ctx,
	);
	const needle = path.trim().toLowerCase();
	const found = overview.notes.find(
		(n) =>
			n.path.toLowerCase() === needle ||
			n.path.toLowerCase().replace(/\.(?:md|markdown|txt)$/u, "") === needle,
	);
	return found?.id;
}

export function buildVaultTool(
	disabled: ReadonlySet<string>,
	defaultScope: DefaultWriteScope,
	dailyFolder: string,
	hereWorkspace: () => WorkspaceId | undefined,
): CodeModeTool {
	return defineTool({
		name: VAULT_TOOL,
		description: DESCRIPTION,
		parameters: obj({
			action: opt(VaultAction),
			id: opt(str({ max: MAX_NOTE_ID_LENGTH })),
			path: opt(str({ max: 512 })),
			space: opt(str({ max: 128 })),
			include_connected: opt(bool()),
			query: opt(str({ max: 300 })),
			tag: opt(str({ max: 120 })),
			type: opt(str({ max: 120 })),
			limit: opt(int({ min: 1, max: 50 })),
			date: opt(str({ max: 32 })),
			append: opt(str({ max: MAX_NOTE_BYTES })),
			center_note_id: opt(str({ max: MAX_NOTE_ID_LENGTH })),
			depth: opt(int({ min: 1, max: 3 })),
			include_ghosts: opt(bool()),
			include_orphans: opt(bool()),
			mode: opt(oneOf("link", "tag")),
			from_note_id: opt(str({ max: MAX_NOTE_ID_LENGTH })),
			target: opt(str({ max: 512 })),
			subpath: opt(str({ max: 256 })),
			source_id: opt(str({ max: MAX_NOTE_ID_LENGTH })),
			target_id: opt(str({ max: MAX_NOTE_ID_LENGTH })),
			line: opt(int({ min: 1 })),
			matched_text: opt(str({ max: 200 })),
		}),
		structuredOutputSchema: unknown(),
		execute: async (args, _api, context) => {
			if (!args.action) {
				return answered({
					help: formatDiscovery(disabled, defaultScope, dailyFolder),
				});
			}

			const needed = ACTION_SWITCH[args.action];
			if (needed && disabled.has(needed)) {
				throw new Error(
					`Vault action "${args.action}" is disabled here (${needed} switch is off).`,
				);
			}

			const result = await chord(async (ctx) => {
				const api = await ctx.get(VaultWorkerApi, {});

				switch (args.action) {
					case "list": {
						const space = resolveSpaceArg(
							args.space,
							"read",
							hereWorkspace,
							defaultScope,
						);
						const overview = await api.overview(
							{
								...(space !== undefined ? { space } : {}),
								...(args.include_connected !== undefined
									? { includeConnected: args.include_connected }
									: {}),
							},
							ctx,
						);
						return {
							scope: space === undefined ? "all" : space || "global",
							total: overview.notes.length,
							notes: overview.notes.map((n) => ({
								id: n.id,
								path: n.path,
								title: n.title,
								space: n.space || "global",
								spaceName: n.spaceName,
								...(n.noteType ? { type: n.noteType } : {}),
								tags: n.tags,
								...(n.pinned ? { pinned: true } : {}),
								links: n.outLinkCount,
								backlinks: n.backlinkCount,
							})),
							spaces: overview.spaces,
							topics: topicCounts(overview.topics),
							tags: overview.tags.slice(0, 30),
							types: overview.types,
						};
					}

					case "search": {
						const space =
							args.space !== undefined
								? resolveSpaceArg(
										args.space,
										"read",
										hereWorkspace,
										defaultScope,
									)
								: undefined;
						return api.search(
							{
								query: args.query ?? "",
								...(space !== undefined ? { space } : {}),
								...(args.include_connected !== undefined
									? { includeConnected: args.include_connected }
									: {}),
								...(args.tag ? { tag: args.tag } : {}),
								...(args.type ? { noteType: args.type } : {}),
								...(args.limit !== undefined ? { limit: args.limit } : {}),
							},
							ctx,
						);
					}

					case "graph": {
						const space =
							args.space !== undefined
								? resolveSpaceArg(
										args.space,
										"read",
										hereWorkspace,
										defaultScope,
									)
								: args.center_note_id
									? undefined
									: hereWorkspace();
						const data = await api.graph(
							{
								...(space !== undefined ? { space } : {}),
								...(args.include_connected !== undefined
									? { includeConnected: args.include_connected }
									: {}),
								...(args.center_note_id
									? { centerNoteId: args.center_note_id }
									: {}),
								...(args.depth !== undefined ? { depth: args.depth } : {}),
								includeGhosts: args.include_ghosts ?? true,
								includeOrphans: args.include_orphans ?? true,
							},
							ctx,
						);
						const hubs = [...data.nodes]
							.filter((n) => !n.ghost)
							.sort((a, b) => b.degree - a.degree)
							.slice(0, 15)
							.map((n) => ({
								id: n.id,
								path: n.path,
								title: n.label,
								space: n.spaceName,
								degree: n.degree,
							}));
						const orphans = data.nodes
							.filter((n) => !n.ghost && n.degree === 0)
							.slice(0, 20)
							.map((n) => ({ id: n.id, path: n.path, title: n.label }));
						const unresolved = data.nodes
							.filter((n) => n.ghost)
							.slice(0, 20)
							.map((n) => ({ target: n.label, mentions: n.degree }));
						return { stats: data.stats, hubs, orphans, unresolved };
					}

					case "diagnose": {
						let noteId = args.id;
						const space =
							args.space !== undefined
								? resolveSpaceArg(
										args.space,
										"read",
										hereWorkspace,
										defaultScope,
									)
								: undefined;
						if (!noteId && args.path) {
							noteId = await resolveNoteIdByPath(api, ctx, args.path, space);
							if (!noteId) throw new Error(`Note not found: ${args.path}`);
						}
						return api.diagnose(
							{
								...(noteId ? { noteId } : {}),
								...(space !== undefined ? { space } : {}),
							},
							ctx,
						);
					}

					case "unlinked_mentions": {
						let noteId = args.id;
						if (!noteId && args.path) {
							const space =
								args.space !== undefined
									? resolveSpaceArg(
											args.space,
											"read",
											hereWorkspace,
											defaultScope,
										)
									: undefined;
							noteId = await resolveNoteIdByPath(api, ctx, args.path, space);
						}
						if (!noteId) {
							throw new Error('unlinked_mentions requires "id" or "path"');
						}
						return api.unlinkedMentions({ noteId }, ctx);
					}

					case "link_mention": {
						if (
							!args.source_id ||
							!args.target_id ||
							args.line === undefined ||
							!args.matched_text
						) {
							throw new Error(
								'link_mention requires "source_id", "target_id", "line", and "matched_text"',
							);
						}
						const linked = await api.linkMention(
							{
								sourceNoteId: args.source_id,
								targetNoteId: args.target_id,
								line: args.line,
								matchedText: args.matched_text,
							},
							ctx,
						);
						return { linked };
					}

					case "complete": {
						const space =
							args.space !== undefined
								? resolveSpaceArg(
										args.space,
										"read",
										hereWorkspace,
										defaultScope,
									)
								: hereWorkspace();
						return api.complete(
							{
								query: args.query ?? "",
								...(args.mode ? { mode: args.mode } : {}),
								...(args.from_note_id ? { fromNoteId: args.from_note_id } : {}),
								...(space !== undefined ? { space } : {}),
								dailyFolder,
							},
							ctx,
						);
					}

					case "embed": {
						if (!args.target) throw new Error('embed requires "target"');
						const space =
							args.space !== undefined
								? resolveSpaceArg(
										args.space,
										"read",
										hereWorkspace,
										defaultScope,
									)
								: hereWorkspace();
						return api.embed(
							{
								targetRaw: args.target,
								...(args.subpath ? { subpath: args.subpath } : {}),
								...(args.from_note_id ? { fromNoteId: args.from_note_id } : {}),
								...(space !== undefined ? { space } : {}),
							},
							ctx,
						);
					}

					case "daily": {
						const space = resolveSpaceArg(
							args.space,
							"write",
							hereWorkspace,
							defaultScope,
						);
						return api.openDaily(
							{
								...(args.date ? { date: args.date } : {}),
								space: space ?? "",
								folder: dailyFolder,
								...(args.append ? { append: args.append } : {}),
							},
							ctx,
						);
					}

					default: {
						throw new Error(`Unknown action "${String(args.action)}"`);
					}
				}
			}, context);

			return answered(result);
		},
	});
}
