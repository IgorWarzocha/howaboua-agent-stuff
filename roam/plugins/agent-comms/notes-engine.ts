// Notes, history, and context rollover engine for howaboua.comms (Durable-native, zero external deps).

import {
	agentTool,
	bool,
	type Context,
	int,
	type JsonValue,
	obj,
	oneOf,
	opt,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import {
	type Conversation,
	type ConversationId,
	type Cursor,
	defineDoc,
	defineDocFamily,
	defineEntry,
	type EntryId,
	GenerationTask,
	type Harness,
	hook,
	section,
	type TaskId,
	ToolTask,
	type ToolTaskInput,
	UserEntry,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	type HarnessTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	CommsSettingsKind,
	type NewWindowRequests,
	type NoteDetail,
	type NoteSummary,
	type RolloverTailMode,
} from "./contract.ts";
import { entryRole, entryText, MAX_READ_CHARS } from "./history.ts";
import { jsonResult } from "./result.ts";

/** Code Mode tool name for `notes`. */
export const NOTES_TOOL = agentTool(CommsSettingsKind.name, "notes");
/** Direct model tool name for `new_context`. */
export const NEW_CONTEXT_TOOL = "new_context";

/** Per-note metadata stored in `NotesState`. */
type NoteMetadata = {
	path: string;
	bytes: number;
	lines: number;
	createdAt: number;
	updatedAt: number;
};

type NoteFreshness = {
	path?: string;
	windowId: string;
	userEntry: EntryId | null;
	taskId: TaskId;
	updatedAt: number;
};

type NotesCatalog = {
	files: NoteMetadata[];
	totalBytes: number;
	lastWrite?: NoteFreshness;
};

/** Window metadata for checkpoint tracking and repeating reminders. */
export type WindowIdentity = {
	id: string;
	number: number;
	startedAt: number;
	previous?: string;
};

/** Rewindable catalog of virtual `/notes/` files for one conversation. */
export const NotesState = defineDoc<NotesCatalog>({
	kind: "howaboua.context.notes-state",
	version: 1,
	scope: "conversation",
	checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
	history: "rewindable",
	fork: "asOf",
	initial: () => ({ files: [], totalBytes: 0 }),
});

/** Rewindable note body document keyed by `/notes/<relative>`. */
const NoteFile = defineDocFamily<{ text: string }, null>({
	kind: "howaboua.context.note-file",
	version: 1,
	family: true,
	scope: "conversation",
	checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
	history: "rewindable",
	fork: "asOf",
	initial: () => ({ text: "" }),
});

/** Per-conversation context window state for checkpoint freshness and reminders. */
export const WindowState = defineDoc<{
	window?: WindowIdentity;
	headMarker?: EntryId;
	idleAnswer?: EntryId;

	taskBoundaryMilestone?: number;
}>({
	kind: "howaboua.context.window-state",
	version: 1,
	scope: "conversation",
	checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
	history: "rewindable",
	fork: "initial",
	initial: () => ({}),
});

const AdvisoryEntry = defineEntry<{
	windowId: string;
	level: number;
	threshold?: number;
	observedAt: number;
}>("howaboua.context.advisory");

const NoteSaveMarkerEntry = defineEntry<{
	windowId: string;
	path: string;
	action: "write" | "append";
	bytes: number;
	updatedAt: number;
}>("howaboua.context.note-marker");

const BROWSE_LIMIT = 40;

/** Validates and normalizes a virtual note path to `/notes/<relative>`. */
function normalizeNotePath(raw: string): string {
	const trimmed = raw.trim().replaceAll("\\", "/");
	const relative = trimmed.startsWith("/notes/")
		? trimmed.slice("/notes/".length)
		: trimmed.startsWith("/")
			? ""
			: trimmed;
	if (trimmed.startsWith("/") && !trimmed.startsWith("/notes/")) {
		throw new Error("Note paths must be relative or start with /notes/");
	}
	const cleaned = relative.replace(/^\/+|\/+$/g, "");
	if (
		!cleaned ||
		Buffer.byteLength(cleaned, "utf8") > 4096 ||
		/\p{Cc}/u.test(cleaned) ||
		cleaned
			.split("/")
			.some(
				(part) =>
					!part || part === "." || part === ".." || part.trim() !== part,
			)
	) {
		throw new Error(`Invalid note path: ${JSON.stringify(raw)}`);
	}
	return `/notes/${cleaned}`;
}

function lineCount(text: string): number {
	return text === "" ? 0 : text.split("\n").length;
}

function appendNoteText(previous: string, chunk: string): string {
	const separator =
		previous && chunk && !previous.endsWith("\n") && !chunk.startsWith("\n")
			? "\n"
			: "";
	return previous + separator + chunk;
}

/** Adopt a new window only after Durable commits the handoff or compaction.
 * A rejected or interrupted tool control must not invalidate a checkpoint. */
export async function ensureWindow(
	tx: Tx,
	conversationId: ConversationId,
	now: number,
): Promise<WindowIdentity> {
	const state = await tx.doc(WindowState, conversationId);
	const marker = (await tx.latestHeadMarker(conversationId))?.id;
	if (!state.window || marker !== state.headMarker) {
		const prior = state.window;
		state.window = {
			id: crypto.randomUUID(),
			number: (prior?.number ?? 0) + 1,
			startedAt: now,
			...(prior ? { previous: prior.id } : {}),
		};
		if (marker === undefined) delete state.headMarker;
		else state.headMarker = marker;
		delete state.taskBoundaryMilestone;
	}
	return state.window;
}

async function latestUserEntry(
	tx: Tx,
	conversationId: ConversationId,
): Promise<EntryId | null> {
	let cursor: Cursor | undefined;
	do {
		const page = await tx.scanEntries(
			{ conversationId, order: "descending" },
			64,
			cursor,
		);
		const entry = page.items.find(
			(item) => item.kind === UserEntry.kind || item.kind === INPUT_ENTRY,
		);
		if (entry) return entry.id;
		cursor = page.next;
	} while (cursor !== undefined);
	return null;
}

/** Follow the actual tool task, including nested Code and Notebook calls.
 * A stored write alone is not proof its call finished before cancellation. */
async function checkpointRound(
	tx: Tx,
	id: ConversationId,
	window: WindowIdentity,
	catalog: NotesCatalog,
) {
	const saved = catalog.lastWrite;
	if (
		!saved?.path ||
		saved.windowId !== window.id ||
		!catalog.files.some((f) => f.path === saved.path && f.bytes > 0)
	)
		return;
	if (saved.userEntry !== (await latestUserEntry(tx, id))) return;
	let task = await tx.task(saved.taskId);
	if (
		task?.state.status !== "terminal" ||
		task.state.outcome.status !== "completed"
	)
		return;
	while (
		task?.kind === ToolTask.definition.name &&
		task.conversationId === id
	) {
		const input = task.input as ToolTaskInput;
		if (input.kind === "model") {
			const marker = await tx.latestHeadMarker(id);
			if (!marker || marker.id < input.assistant) return input.assistant;
			return;
		}
		task = await tx.task(input.parent);
	}
}

export async function freshForRequest(
	tx: Tx,
	id: ConversationId,
	window: WindowIdentity,
	catalog: NotesCatalog,
) {
	const round = await checkpointRound(tx, id, window, catalog);
	if (!round) return false;
	let cursor: Cursor | undefined;
	let rounds = 0;
	do {
		const page = await tx.scanEntries(
			{ conversationId: id, order: "descending", minEntryId: round },
			64,
			cursor,
		);
		for (const entry of page.items) {
			if (entry.id === round) return true;
			if (entry.model?.[0]?.role === "assistant" && ++rounds > 1) return false;
			if (entry.kind === INPUT_ENTRY || entry.kind === UserEntry.kind)
				return false;
		}
		cursor = page.next;
	} while (cursor !== undefined);
	return false;
}

function toSummary(meta: NoteMetadata): NoteSummary {
	return {
		path: meta.path,
		bytes: meta.bytes,
		lines: meta.lines,
		createdAt: meta.createdAt,
		updatedAt: meta.updatedAt,
	};
}

/** Lists all saved notes for a conversation (sorted by path). */
export async function listSavedNotes(
	harness: Harness,
	conversationId: ConversationId,
	context: Context,
): Promise<NoteSummary[]> {
	return harness.commit(async (tx) => {
		const catalog = await tx.doc(NotesState, conversationId);
		return [...catalog.files]
			.sort((a, b) => a.path.localeCompare(b.path))
			.map(toSummary);
	}, context);
}

/** Reads a single saved note body and metadata, or `null` if absent. */
export async function readSavedNote(
	harness: Harness,
	conversationId: ConversationId,
	rawPath: string,
	context: Context,
): Promise<NoteDetail | null> {
	const path = normalizeNotePath(rawPath);
	return harness.commit(async (tx) => {
		const catalog = await tx.doc(NotesState, conversationId);
		const meta = catalog.files.find((f) => f.path === path);
		if (!meta) return null;
		const body = await tx.doc(NoteFile, conversationId, path, null);
		return { ...toSummary(meta), text: body.text };
	}, context);
}

/** Both editor and tool writes invalidate any receipt for the old body.
 * Only the tool records a new receipt after updating the file. */
function replaceNote(
	catalog: NotesCatalog,
	body: { text: string },
	path: string,
	text: string,
	now: () => number,
) {
	const index = catalog.files.findIndex((f) => f.path === path);
	const prev = catalog.files[index];
	const updatedAt = now();
	const bytes = Buffer.byteLength(text, "utf8");
	const meta: NoteMetadata = {
		path,
		bytes,
		lines: lineCount(text),
		createdAt: prev?.createdAt ?? updatedAt,
		updatedAt,
	};
	body.text = text;
	const files = [...catalog.files];
	if (index < 0) files.push(meta);
	else files[index] = meta;
	catalog.files = files;
	catalog.totalBytes = catalog.totalBytes - (prev?.bytes ?? 0) + bytes;
	if (catalog.lastWrite?.path === path) delete catalog.lastWrite;
	return { meta, created: prev === undefined };
}

/** Writes or replaces a saved note from UI or tools. */
export async function writeSavedNote(
	harness: Harness,
	conversationId: ConversationId,
	rawPath: string,
	text: string,
	context: Context,
	now: () => number = Date.now,
): Promise<NoteSummary> {
	const path = normalizeNotePath(rawPath);
	return harness.commit(async (tx) => {
		const catalog = await tx.doc(NotesState, conversationId);
		const body = await tx.doc(NoteFile, conversationId, path, null);
		const { meta } = replaceNote(catalog, body, path, text, now);
		return toSummary(meta);
	}, context);
}

async function removeNote(
	tx: Tx,
	conversationId: ConversationId,
	catalog: NotesCatalog,
	path: string,
) {
	const prev = catalog.files.find((f) => f.path === path);
	if (!prev) return false;
	const body = await tx.doc(NoteFile, conversationId, path, null);
	body.text = "";
	catalog.files = catalog.files.filter((f) => f.path !== path);
	catalog.totalBytes = Math.max(0, catalog.totalBytes - prev.bytes);
	if (catalog.lastWrite?.path === path) delete catalog.lastWrite;
	return true;
}

/** Deletes a saved note from a conversation. */
export async function deleteSavedNote(
	harness: Harness,
	conversationId: ConversationId,
	rawPath: string,
	context: Context,
): Promise<boolean> {
	const path = normalizeNotePath(rawPath);
	return harness.commit(async (tx) => {
		const catalog = await tx.doc(NotesState, conversationId);
		return removeNote(tx, conversationId, catalog, path);
	}, context);
}

/** Creates the `notes` tool. */
export function createNotesTool(
	onChange: () => void,
	now: () => number = Date.now,
	getNoteSaveMarkers: () => boolean = () => false,
	sharedAgents: () => ReadonlyMap<string, ConversationId> | undefined = () =>
		undefined,
): HarnessTool {
	return defineTool({
		name: NOTES_TOOL,
		description:
			"Persistent virtual /notes/ checkpoint store in SQLite. Actions: list, read, search, write, append, delete. Pass {} for action help.",
		parameters: obj({
			action: opt(oneOf("list", "read", "search", "write", "append", "delete")),
			agent: opt(str({ min: 1, max: 200 })),
			path: opt(str({ max: 4096 })),
			content: opt(str({ max: 200_000 })),
			query: opt(str({ max: 500 })),
			offset: opt(int({ min: 0 })),
		}),
		structuredOutputSchema: unknown(),
		replay: "unsafe",
		executionMode: "sequential",
		execute: async (args, api, context) => {
			const action = args.action;
			const family = sharedAgents();
			const canShare =
				family && [...family.values()].includes(api.conversationId);
			if (!action) {
				const help: Record<string, JsonValue> = {
					actions: {
						list: "List saved notes and sizes",
						read: "Read note by path (optional offset)",
						search: "Case-insensitive search across note paths and text",
						write: "Write/replace note at relative path or /notes/<path>",
						append: "Append text to note",
						delete: "Delete note by path",
					},
					note: "Virtual /notes/ paths live in SQLite and survive context rollover.",
					...(canShare
						? {
								agents: [...family.keys()],
								sharing:
									"Pass agent to list, read or search peer notes. Writes are local.",
							}
						: {}),
				};
				return jsonResult(help);
			}
			const result = await api.commit(
				async (tx): Promise<Record<string, JsonValue>> => {
					let owner = api.conversationId;
					if (args.agent !== undefined) {
						if (action !== "list" && action !== "read" && action !== "search")
							throw new Error("Shared notes are read-only");
						const peer = canShare ? family.get(args.agent) : undefined;
						if (peer === undefined || !(await tx.conversation(peer)))
							throw new Error("No such shared agent");
						owner = peer;
					}
					const catalog = await tx.doc(NotesState, owner);
					switch (action) {
						case "list": {
							const files = [...catalog.files]
								.sort(
									(a, b) =>
										b.updatedAt - a.updatedAt || a.path.localeCompare(b.path),
								)
								.slice(args.offset ?? 0, (args.offset ?? 0) + BROWSE_LIMIT)
								.map(toSummary);
							return {
								files,
								total: catalog.files.length,
								totalBytes: catalog.totalBytes,
							};
						}
						case "read": {
							if (!args.path) throw new Error("notes read requires path");
							const path = normalizeNotePath(args.path);
							const meta = catalog.files.find((f) => f.path === path);
							if (!meta) throw new Error(`Note not found: ${path}`);
							const text = (await tx.doc(NoteFile, owner, path, null)).text;
							const offset = args.offset ?? 0;
							const slice = text.slice(offset, offset + MAX_READ_CHARS);
							const hasMore = offset + slice.length < text.length;
							return {
								...toSummary(meta),
								content: slice,
								hasMore,
								...(hasMore ? { nextOffset: offset + slice.length } : {}),
							};
						}
						case "search": {
							const needle = args.query?.trim().toLowerCase() ?? "";
							if (!needle) throw new Error("notes search requires query");
							const hits: Record<string, JsonValue>[] = [];
							for (const file of catalog.files) {
								const text = (await tx.doc(NoteFile, owner, file.path, null))
									.text;
								const folded = text.toLowerCase();
								const idx = folded.indexOf(needle);
								const pathHit = file.path.toLowerCase().includes(needle);
								if (idx < 0 && !pathHit) continue;
								const snippet =
									idx < 0
										? text.slice(0, 140).replace(/\s+/g, " ").trim()
										: text
												.slice(
													Math.max(0, idx - 60),
													Math.min(text.length, idx + needle.length + 80),
												)
												.replace(/\s+/g, " ")
												.trim();
								hits.push({ ...toSummary(file), snippet });
								if (hits.length >= BROWSE_LIMIT) break;
							}
							return { hits, total: hits.length };
						}
						case "write":
						case "append": {
							const window = await ensureWindow(tx, api.conversationId, now());
							if (!args.path) throw new Error(`notes ${action} requires path`);
							const path = normalizeNotePath(args.path);
							const content = args.content ?? "";
							const body = await tx.doc(
								NoteFile,
								api.conversationId,
								path,
								null,
							);
							const text =
								action === "append"
									? appendNoteText(body.text, content)
									: content;
							const { meta, created } = replaceNote(
								catalog,
								body,
								path,
								text,
								now,
							);
							const { bytes, updatedAt } = meta;
							if (content.trim())
								catalog.lastWrite = {
									path,
									windowId: window.id,
									userEntry: await latestUserEntry(tx, api.conversationId),
									taskId: api.taskId,
									updatedAt,
								};
							const marked = getNoteSaveMarkers();
							if (marked) {
								await tx.appendEntry(NoteSaveMarkerEntry, api.conversationId, {
									data: { windowId: window.id, path, action, bytes, updatedAt },
								});
							}
							return {
								...toSummary(meta),
								created,
								...(marked ? { marker: true } : {}),
							};
						}
						case "delete": {
							if (!args.path) throw new Error("notes delete requires path");
							const path = normalizeNotePath(args.path);
							return {
								path,
								deleted: await removeNote(tx, owner, catalog, path),
							};
						}
					}
				},
				context,
			);
			if (action === "write" || action === "append" || action === "delete") {
				onChange();
			}
			return jsonResult(result);
		},
	});
}

export async function handoffText(
	tx: Tx,
	id: ConversationId,
	window: WindowIdentity,
	catalog: NotesCatalog,
	tail: RolloverTailMode,
	summary?: string,
) {
	const tailLines: string[] = [];
	if (tail !== "off") {
		const marker = await tx.latestHeadMarker(id);
		const page = await tx.scanEntries(
			{
				conversationId: id,
				order: "descending",
				...(marker ? { minEntryId: marker.head } : {}),
			},
			24,
		);
		const excerptLimit = tail === "full" ? 1200 : 320;
		const maxItems = tail === "full" ? 10 : 6;
		const picked: string[] = [];
		for (const entry of page.items) {
			const role = entryRole(entry);
			if (!role) continue;
			const text = entryText(entry).trim();
			if (!text) continue;
			const clipped =
				text.length > excerptLimit ? `${text.slice(0, excerptLimit)}…` : text;
			picked.push(`- **${role}**: ${clipped.replace(/\n+/g, " ")}`);
			if (picked.length >= maxItems) break;
		}
		if (picked.length > 0) {
			picked.reverse();
			tailLines.push("", "## Recent context", ...picked);
		}
	}
	const nextNumber = window.number + 1;

	const noteList = [...catalog.files]
		.sort((a, b) => b.updatedAt - a.updatedAt)
		.map((f) => `- \`${f.path}\` (${f.lines} lines, ${f.bytes} bytes)`);
	const lines = [
		`# Context Rollover #${nextNumber}`,
		"",
		summary?.trim() ||
			"Continuing from saved notes in the fresh context window.",
		"",
		"## Saved notes",
		...(noteList.length > 0 ? noteList : ["- (none)"]),
		...tailLines,
		"",
		'Read relevant notes via `notes` (`action: "read"`) and earlier messages via `history` if needed.',
	];
	return lines.join("\n");
}

/** Creates the checkpoint-gated `new_context` tool using Durable's `control.handoff`. */
export function createNewContextTool(
	now: () => number = Date.now,
	getOptions: () => {
		rolloverTail: RolloverTailMode;
		newWindowRequests: NewWindowRequests;
	} = () => ({
		rolloverTail: "off",
		newWindowRequests: "unrestricted",
	}),
): HarnessTool {
	return defineTool({
		name: NEW_CONTEXT_TOOL,
		direct: true,
		callers: ["model"],
		description:
			"Roll over to a fresh context window after saving current state via notes. Keeps Pi Roam's Markdown handoff viewer intact. Pass summary text and optional resume:false when the entire request is complete. Call directly, not from Code Mode.",
		parameters: obj({
			summary: opt(str({ max: 50_000 })),
			resume: opt(bool()),
		}),
		replay: "unsafe",
		execute: async (args, api, context) => {
			const opts = getOptions();
			if (opts.newWindowRequests === "off") {
				throw new Error(
					"Agent-initiated context rollover is disabled in Comms settings.",
				);
			}
			const seed = await api.commit(async (tx) => {
				const window = await ensureWindow(tx, api.conversationId, now());
				const catalog = await tx.doc(NotesState, api.conversationId);
				if (!(await freshForRequest(tx, api.conversationId, window, catalog))) {
					throw new Error(
						"Save current state via notes in this or the immediately preceding tool round before new_context.",
					);
				}
				return handoffText(
					tx,
					api.conversationId,
					window,
					catalog,
					opts.rolloverTail,
					args.summary,
				);
			}, context);
			if (args.resume === false) {
				return {
					output: [
						{
							type: "text",
							text: "Checkpoint verified. Handing off and waiting for the next turn.",
						},
					],
					control: { handoff: seed, terminate: true },
				};
			}
			return {
				output: [
					{
						type: "text",
						text: "Rolling over to a fresh context window with saved note paths.",
					},
				],
				control: { handoff: seed },
			};
		},
	});
}

/** Strengthened Notes guidance prompt section. */
export function createNotesSection(
	getOptions: () => {
		manual: boolean;
		taskCompletionRollover: boolean;
		shareSubagentContext: boolean;
	} = () => ({
		manual: true,
		taskCompletionRollover: false,
		shareSubagentContext: false,
	}),
) {
	return section("notes", async (input, context) => {
		const opts = getOptions();
		const catalog = await input.read.snapshot(
			NotesState,
			input.conversationId,
			context,
		);
		const recent = [...(catalog?.files ?? [])]
			.sort((a, b) => b.updatedAt - a.updatedAt || a.path.localeCompare(b.path))
			.slice(0, 5)
			.map((f) => `- ${f.path} (${f.lines} lines, ${f.bytes} bytes)`);
		const lines = [
			"notes: Required checkpoint store. Rollover drops conversation; only saved /notes/ survive. Save active task state before substantive replies via write/append (relative path, content). Virtual paths only; never store repo deliverables there.",
			...(opts.manual
				? [
						"Before new_context, save via notes in the same or immediately preceding tool round. Wait for the write to succeed.",
					]
				: []),
			...(opts.taskCompletionRollover
				? [
						"After an answer with a fresh checkpoint, context rolls over automatically.",
					]
				: []),
			...(opts.shareSubagentContext
				? [
						"Shared notes and history: list/read/search with agent: main or an active subagent name. Writes are local.",
					]
				: []),
			...(recent.length > 0 ? ["Recent notes:", ...recent] : []),
		];
		return lines.join("\n");
	});
}

/** Repeating N-token task-boundary reminder hook. */
export function createReminderHook(
	getThreshold: () => number,
	getEnabled: () => boolean,
	getConversation: (
		id: ConversationId,
		context: Context,
	) => Promise<Conversation | undefined>,
	now: () => number = Date.now,
) {
	return hook(GenerationTask, {
		async afterTools(assistant, _results, api, context) {
			const threshold = getThreshold();
			if (!getEnabled() || threshold <= 0) return;
			const conv = await getConversation(api.conversationId, context);
			if (!conv) return;
			await conv.commit(async (tx) => {
				const msg = (await tx.entry(assistant))?.model?.[0];
				const used =
					msg && msg.role === "assistant"
						? msg.usage.input +
							msg.usage.cacheRead +
							msg.usage.cacheWrite +
							msg.usage.output
						: 0;
				if (used < threshold) return;
				const window = await ensureWindow(tx, api.conversationId, now());
				const state = await tx.doc(WindowState, api.conversationId);
				const milestone = Math.floor(used / threshold) * threshold;
				const catalog = await tx.doc(NotesState, api.conversationId);
				if (await checkpointRound(tx, api.conversationId, window, catalog))
					return;
				const last = state.taskBoundaryMilestone ?? 0;
				if (last >= milestone) return;
				state.taskBoundaryMilestone = milestone;
				const fmt = (n: number) => `${Math.round(n / 1000)}k`;
				const text = `~${fmt(used)} tokens used without a current checkpoint. Save current state via notes before continuing or calling new_context.`;
				await tx.appendEntry(AdvisoryEntry, api.conversationId, {
					data: {
						windowId: window.id,
						level: 0,
						threshold: milestone,
						observedAt: now(),
					},
					model: [{ role: "user", content: text, timestamp: now() }],
				});
			}, context);
		},
	});
}
