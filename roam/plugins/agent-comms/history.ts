import {
	agentTool,
	int,
	obj,
	oneOf,
	opt,
	str,
	unknown,
	withCancel,
	type Context,
	type JsonValue,
} from "@earendil-works/pi-roam/v1";
import {
	INPUT_ENTRY,
	conversationKey,
} from "@earendil-works/pi-roam/v1/harness";
import { SearchHistory } from "@earendil-works/pi-roam/v1/search";
import {
	chord,
	UserEntry,
	type ConversationId,
	type Cursor,
	type EntryId,
} from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	type HarnessTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { CommsSettingsKind } from "./contract.ts";
import { jsonResult } from "./result.ts";

export const MAX_READ_CHARS = 24_000;

async function rankedSearch(
	id: ConversationId,
	query: string,
	before: EntryId,
	limit: number,
	context: Context,
) {
	const bounded = withCancel(context);
	const timeout = new Error(
		"Roam history index unavailable. Use history list or read.",
	);
	const timer = setTimeout(() => bounded.cancel(timeout), 5000);
	try {
		return await chord(
			async (ctx) =>
				(await ctx.get(SearchHistory, {})).search(
					{ conversation: conversationKey(id), query, before, limit },
					ctx,
				),
			bounded.context,
		);
	} finally {
		clearTimeout(timer);
	}
}
/** Code Mode tool name for `history`. */
export const HISTORY_TOOL = agentTool(CommsSettingsKind.name, "history");
/** Creates the `history` tool reading entries from this conversation. */
export function createHistoryTool(
	getRanked: () => boolean = () => false,
	sharedAgents: () => ReadonlyMap<string, ConversationId> | undefined = () =>
		undefined,
): HarnessTool {
	return defineTool({
		name: HISTORY_TOOL,
		description:
			"List, read, or search earlier conversation entries (including before compaction or handoff). Pass {} for help.",
		parameters: obj({
			action: opt(oneOf("list", "read", "search")),
			agent: opt(str({ min: 1, max: 200 })),
			entryId: opt(int({ min: 1 })),
			offset: opt(int({ min: 0 })),
			query: opt(str({ max: 500 })),
			role: opt(oneOf("user", "assistant")),
			limit: opt(int({ min: 1, max: 50 })),
			before: opt(int({ min: 1 })),
		}),
		structuredOutputSchema: unknown(),
		replay: "safe",
		execute: async (args, api, context) => {
			const family = sharedAgents();
			const canShare =
				family && [...family.values()].includes(api.conversationId);
			const owner =
				args.agent === undefined
					? api.conversationId
					: canShare
						? family.get(args.agent)
						: undefined;
			if (owner === undefined) throw new Error("No such shared agent");
			const action =
				args.action ?? (args.query === undefined ? undefined : "search");
			if (!action) {
				return jsonResult({
					...(canShare
						? {
								agents: [...family.keys()],
								sharing:
									"Pass agent to read or search peer conversation history.",
							}
						: {}),
					actions: {
						list: "List recent user/assistant entries (optional role, limit, before)",
						read: "Read one entry by entryId; continue with offset: nextOffset",
						search:
							"Literal search (role, limit, before). Ranked mode searches indexed history before the current context, max 20 hits. A role filter or no prior context uses literal search.",
					},
				});
			}
			const limit = args.limit ?? 15;
			const query = action === "search" ? (args.query?.trim() ?? "") : "";
			if (action === "search" && !query)
				throw new Error("history search requires query");
			if (
				action === "search" &&
				getRanked() &&
				!args.role &&
				owner === api.conversationId
			) {
				const bounds = await api.commit(async (tx) => {
					const before = (await tx.latestHeadMarker(owner))?.head;
					if (!before) return;
					const upper = Math.min(before, args.before ?? before);
					const inherited = (await tx.conversation(owner))?.parent?.at ?? 0;
					if (upper <= inherited + 1)
						return { before: upper as EntryId, through: 0 };
					const page = await tx.scanEntries(
						{
							conversationId: owner,
							order: "descending",
							minEntryId: (inherited + 1) as EntryId,
							maxEntryId: (upper - 1) as EntryId,
						},
						1,
					);
					return { before: upper as EntryId, through: page.items[0]?.id ?? 0 };
				}, context);
				if (bounds) {
					const matches = await rankedSearch(
						owner,
						query,
						bounds.before,
						Math.min(limit, 20),
						context,
					);
					return jsonResult({
						items: matches.hits.map(({ entry, role, snippet }) => ({
							entryId: entry,
							role,
							snippet,
						})),
						more: matches.more,
						incomplete: matches.indexedThrough < bounds.through,
						before: bounds.before,
					});
				}
			}
			const result = await api.commit(
				async (tx): Promise<Record<string, JsonValue>> => {
					if (action === "read") {
						if (args.entryId === undefined)
							throw new Error("history read requires entryId");
						const entry = await tx.entry(args.entryId as EntryId);
						if (!entry || entry.conversationId !== owner) {
							throw new Error(`Entry not found: ${args.entryId}`);
						}
						const offset = args.offset ?? 0;
						const body = entryText(entry);
						const text = body.slice(offset, offset + MAX_READ_CHARS);
						const nextOffset = offset + text.length;
						return {
							entryId: entry.id,
							kind: entry.kind,
							text,
							...(nextOffset < body.length ? { nextOffset } : {}),
						};
					}
					const needle = query.toLowerCase();
					const items: {
						entryId: number;
						role: "user" | "assistant";
						snippet: string;
					}[] = [];
					let cursor: Cursor | undefined;
					do {
						const page = await tx.scanEntries(
							{
								conversationId: owner,
								order: "descending",
								...(args.before === undefined
									? {}
									: { maxEntryId: (args.before - 1) as EntryId }),
							},
							64,
							cursor,
						);
						for (const entry of page.items) {
							if (entry.conversationId !== owner) continue;
							const role = entryRole(entry);
							if (!role) continue;
							if (args.role && role !== args.role) continue;
							const text = entryText(entry);
							if (!text) continue;
							if (needle && !text.toLowerCase().includes(needle)) continue;

							items.push({
								entryId: entry.id,
								role,
								snippet: snippetOf(text, needle),
							});
							if (items.length >= limit) break;
						}
						if (items.length >= limit) break;
						cursor = page.next;
					} while (cursor !== undefined);
					return { items };
				},
				context,
			);
			return jsonResult(result);
		},
	});
}

export function entryRole(entry: {
	kind: string;
	model?: readonly { role: string }[];
}): "user" | "assistant" | undefined {
	const first = entry.model?.[0];
	if (
		(entry.kind === INPUT_ENTRY || entry.kind === UserEntry.kind) &&
		first?.role === "user"
	)
		return "user";
	if (first?.role === "assistant") return "assistant";
	return undefined;
}

export function entryText(entry: {
	model?: readonly { content: unknown }[];
}): string {
	const first = entry.model?.[0];
	if (!first) return "";
	if (typeof first.content === "string") return first.content;
	if (!Array.isArray(first.content)) return "";
	return first.content
		.flatMap((part) => {
			if (
				part &&
				typeof part === "object" &&
				"type" in part &&
				part.type === "text" &&
				"text" in part
			) {
				return typeof part.text === "string" ? [part.text] : [];
			}
			return [];
		})
		.join("\n");
}

function snippetOf(text: string, needle: string): string {
	const compact = text.replace(/\s+/g, " ").trim();
	if (!needle)
		return compact.length > 200 ? `${compact.slice(0, 200)}…` : compact;
	const idx = compact.toLowerCase().indexOf(needle);
	if (idx < 0) return compact.slice(0, 200);
	const start = Math.max(0, idx - 60);
	const end = Math.min(compact.length, idx + needle.length + 120);
	return `${start > 0 ? "…" : ""}${compact.slice(start, end)}${end < compact.length ? "…" : ""}`;
}
