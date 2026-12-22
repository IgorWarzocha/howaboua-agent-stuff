import {
	agentTool,
	checkValue,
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
import { CommsSettingsKind } from "../contract.ts";
import {
	BROWSE_PAGE_LIMIT,
	READ_BYTES,
	browsePage,
	pageCursor,
	jsonBytes,
	textPageEnd,
} from "../paging.ts";
import { jsonResult } from "../result.ts";
import { ACTION_HELP, HISTORY_DESCRIPTION } from "../shared/tool-copy.ts";

type HistoryItem = {
	entryId: number;
	role: "user" | "assistant";
	snippet: string;
};

const fields = {
	list: ["role"],
	read: ["entryId"],
	search: ["query", "role", "before"],
};
const HistoryParameters = obj({
	action: opt(oneOf("list", "read", "search")),
	agent: opt(str({ min: 1, max: 200 })),
	entryId: opt(int({ min: 1, max: Number.MAX_SAFE_INTEGER })),
	query: opt(str({ max: 500 })),
	role: opt(oneOf("user", "assistant")),
	before: opt(int({ min: 1, max: Number.MAX_SAFE_INTEGER })),
	cursor: opt(str({ min: 1, max: 64 })),
});

async function rankedSearch(
	id: ConversationId,
	query: string,
	before: EntryId,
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
					{
						conversation: conversationKey(id),
						query,
						before,
						limit: BROWSE_PAGE_LIMIT,
					},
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
		description: `${HISTORY_DESCRIPTION}, including before compaction or handoff. ${ACTION_HELP}`,
		parameters: HistoryParameters,
		structuredOutputSchema: unknown(),
		replay: "safe",
		execute: async (args, api, context) => {
			if (checkValue(HistoryParameters, args) !== undefined)
				throw new Error("Invalid history arguments. {}→actions+args");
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
			if (!action && Object.keys(args).length)
				throw new Error("Supply history action or query. {}→actions+args");
			if (!action) {
				return jsonResult({
					...(canShare
						? {
								agents: [...family.keys()],
								sharing: "agent→list, read or search peer conversation",
							}
						: {}),
					actions: {
						list: "Recent user/assistant entries. Optional role",
						read: "One entry by entryId",
						search:
							"query. Ranked→top 20 before current context. Optional before: exclusive entry ID. Role filter, peer or no prior context→paged literal search",
					},
					paging: "has_more→same args + cursor:next_cursor",
				});
			}
			const unexpected = Object.keys(args).find(
				(key) =>
					!["action", "agent", "cursor", ...fields[action]].includes(key),
			);
			if (unexpected)
				throw new Error("history " + action + " does not accept " + unexpected);
			const query = action === "search" ? (args.query?.trim() ?? "") : "";
			const scope = [
				"history",
				owner,
				action,
				query,
				args.role,
				args.entryId,
				args.before,
			];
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
						context,
					);
					const items = matches.hits.map(({ entry, role, snippet }) => ({
						entryId: entry,
						role,
						snippet,
					}));
					// SearchHistory ranks at most 20 hits. Its before bound cannot advance rank.
					const cursor = pageCursor(
						[...scope, bounds.before, items.map((item) => item.entryId)],
						args.cursor,
					);
					const start =
						cursor.position === undefined
							? 0
							: items.findIndex((item) => item.entryId === cursor.position);
					if (start < 0) throw new Error("Invalid ranked history cursor");
					return jsonResult(
						browsePage(
							items.slice(start),
							cursor,
							"items",
							(item) => item.entryId,
							{
								ranked_truncated: matches.more,
								...(matches.more
									? { hint: "Top 20 only. Set role for paged literal search" }
									: {}),
								incomplete: matches.indexedThrough < bounds.through,
								before: bounds.before,
							},
						),
					);
				}
			}
			if (args.before !== undefined)
				throw new Error(
					"before requires ranked history search. Use cursor for pagination",
				);
			const page = pageCursor(scope, args.cursor);
			const result = await api.commit(
				async (tx): Promise<Record<string, JsonValue>> => {
					if (action === "read") {
						if (args.entryId === undefined)
							throw new Error("history read requires entryId");
						const entry = await tx.entry(args.entryId as EntryId);
						if (!entry || entry.conversationId !== owner) {
							throw new Error(`Entry not found: ${args.entryId}`);
						}
						const body = entryText(entry);
						const offset = page.position ?? 0;
						if (offset && offset >= body.length)
							throw new Error("Invalid history read cursor");
						const meta = { entryId: entry.id, kind: entry.kind };
						const available =
							READ_BYTES -
							jsonBytes({ ...meta, text: "", ...page.page(body.length) });
						const end = textPageEnd(body, offset, available);
						if (end === offset && offset < body.length)
							throw new Error("History entry exceeds page budget");
						return {
							...meta,
							text: body.slice(offset, end),
							...page.page(end < body.length ? end : undefined),
						};
					}
					const needle = query.toLowerCase();
					const items: HistoryItem[] = [];
					let cursor: Cursor | undefined;
					do {
						const batch = await tx.scanEntries(
							{
								conversationId: owner,
								order: "descending",
								...(page.position === undefined
									? {}
									: { maxEntryId: page.position as EntryId }),
							},
							64,
							cursor,
						);
						for (const entry of batch.items) {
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
							if (items.length > BROWSE_PAGE_LIMIT) break;
						}
						if (items.length > BROWSE_PAGE_LIMIT) break;
						cursor = batch.next;
					} while (cursor !== undefined);
					return browsePage(items, page, "items", (item) => item.entryId);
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
