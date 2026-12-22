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
import { AdvisoryEntry, WindowEntry } from "../notices.ts";
import {
	type Conversation,
	type ConversationId,
	type Cursor,
	defineDoc,
	defineDocFamily,
	defineEntry,
	type EntryId,
	GenerationTask,
	type HookApi,
	type Harness,
	hook,
	LiveDoc,
	section,
	type TaskId,
	ToolTask,
	type ToolTaskInput,
	UserEntry,
	type Tx,
	type Usage,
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
} from "../contract.ts";
import { entryRole, entryText } from "./history.ts";
import { jsonResult } from "../result.ts";
import { appendNoteText, compareNotesForBrowse } from "../shared/notes.ts";
import {
	renderPressureReminder,
	renderTaskBoundaryReminder,
	reminderProgress,
	nextReminder,
} from "../shared/reminders.ts";
import {
	ACTION_HELP,
	CHECKPOINT_DESCRIPTION,
	RESUME_DESCRIPTION,
} from "../shared/tool-copy.ts";

import {
	NOTES_ROUTING_GUIDELINE,
	WINDOW_GUIDANCE,
} from "../shared/notes-guidance.ts";
import {
	buildSearchSnippets,
	normalizeRelativeNotePath,
} from "../shared/agent-comms-core/note-paths.ts";
import {
	MAX_BROWSE_BYTES,
	MAX_READ_BYTES,
	jsonBytes,
	pageCount,
	textPage,
} from "../shared/agent-comms-core/paging.ts";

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
	/** The latest local write that was refused. Its cell cannot also roll over. */
	failedWrite?: TaskId;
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
	startup?: EntryId;
	idleAnswer?: EntryId;
	savedAnswer?: EntryId;
	completion?: { first: EntryId; task: TaskId };

	taskBoundaryMilestone?: number;
	checkpointLevel?: number;
}>({
	kind: "howaboua.context.window-state",
	version: 1,
	scope: "conversation",
	checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
	history: "rewindable",
	fork: "initial",
	initial: () => ({}),
});

const NoteSaveMarkerEntry = defineEntry<{
	windowId: string;
	path: string;
	action: "write" | "append";
	bytes: number;
	updatedAt: number;
}>("howaboua.context.note-marker");

const BROWSE_LIMIT = 40;
const MAX_READ_UNITS = 24_000;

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
	const cleaned = normalizeRelativeNotePath(relative);
	if (Buffer.byteLength(cleaned) > 4096)
		throw new Error("Note path exceeds 4096 bytes");
	return `/notes/${cleaned}`;
}

function lineCount(text: string): number {
	return text === "" ? 0 : text.split("\n").length;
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
		delete state.startup;
		delete state.checkpointLevel;
		delete state.savedAnswer;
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

// Reminders concern this entire window. Only rollover needs a save for the latest input.
async function completedWindowSave(
	tx: Tx,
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
	const task = await tx.task(saved.taskId);
	if (
		task?.state.status !== "terminal" ||
		task.state.outcome.status !== "completed"
	)
		return;
	return { saved, task };
}

/** Follow the actual tool task, including nested Code and Notebook calls.
 * A stored write alone is not proof its call finished before cancellation. */
export async function checkpointRound(
	tx: Tx,
	id: ConversationId,
	window: WindowIdentity,
	catalog: NotesCatalog,
) {
	const proof = await completedWindowSave(tx, window, catalog);
	if (!proof || proof.saved.userEntry !== (await latestUserEntry(tx, id)))
		return;
	const round = await callingRound(tx, id, proof.task);
	if (!round) return;
	const marker = await tx.latestHeadMarker(id);
	if (!marker || marker.id < round) return round;
}

async function callingRound(
	tx: Tx,
	id: ConversationId,
	task: Awaited<ReturnType<Tx["task"]>>,
) {
	while (
		task?.kind === ToolTask.definition.name &&
		task.conversationId === id
	) {
		const input = task.input as ToolTaskInput;
		if (input.kind === "model") return input.assistant;
		task = await tx.task(input.parent);
	}
}

function usedTokens(usage: Usage) {
	return usage.input + usage.cacheRead + usage.cacheWrite + usage.output;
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

/** The model's own call behind `taskId`, through any cells between them. */
async function callingTool(tx: Tx, id: ConversationId, taskId: TaskId) {
	let task = await tx.task(taskId);
	let nested = false;
	while (
		task?.kind === ToolTask.definition.name &&
		task.conversationId === id
	) {
		const input = task.input as ToolTaskInput;
		if (input.kind === "model") {
			const message = (await tx.entry(input.assistant))?.model?.[0];
			const call =
				message?.role === "assistant"
					? message.content.find(
							(part) => part.type === "toolCall" && part.id === input.callId,
						)
					: undefined;
			return {
				nested,
				task: task.id,
				name: call?.type === "toolCall" ? call.name : undefined,
			};
		}
		nested = true;
		task = await tx.task(input.parent);
	}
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

function notePage(
	key: "files" | "hits",
	items: Record<string, JsonValue>[],
	offset: number,
	metadata: { total: number; totalBytes?: number },
): Record<string, JsonValue> {
	const envelope = jsonBytes({
		[key]: [],
		...metadata,
		hasMore: true,
		nextOffset: Number.MAX_SAFE_INTEGER,
	});
	const count = pageCount(
		items,
		BROWSE_LIMIT,
		MAX_BROWSE_BYTES,
		() => envelope,
	);
	if (!count && items.length)
		throw new Error("Note metadata exceeds page budget");
	return {
		[key]: items.slice(0, count),
		...metadata,
		...(count < items.length
			? { hasMore: true, nextOffset: offset + count }
			: {}),
	};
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
		description: `${CHECKPOINT_DESCRIPTION} under /notes/. ${ACTION_HELP}`,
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
					note: "Virtual /notes/ paths survive rollover",
					...(canShare
						? {
								agents: [...family.keys()],
								sharing:
									"agent→list, read or search peer notes. Local writes only",
							}
						: {}),
				};
				return jsonResult(help);
			}
			const run = api.commit(async (tx): Promise<Record<string, JsonValue>> => {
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
						const offset = args.offset ?? 0;
						const files = [...catalog.files]
							.sort(compareNotesForBrowse)
							.slice(offset, offset + BROWSE_LIMIT + 1)
							.map(toSummary);
						return notePage("files", files, offset, {
							total: catalog.files.length,
							totalBytes: catalog.totalBytes,
						});
					}
					case "read": {
						if (!args.path) throw new Error("notes read requires path");
						const path = normalizeNotePath(args.path);
						const meta = catalog.files.find((f) => f.path === path);
						if (!meta) throw new Error(`Note not found: ${path}`);
						const text = (await tx.doc(NoteFile, owner, path, null)).text;
						const offset = args.offset ?? 0;
						const envelope = jsonBytes({
							...toSummary(meta),
							content: "",
							hasMore: false,
							nextOffset: Number.MAX_SAFE_INTEGER,
						});
						let { end } = textPage(text, offset, MAX_READ_BYTES - envelope);
						if (end > offset + MAX_READ_UNITS) {
							end = offset + MAX_READ_UNITS;
							if ((text.codePointAt(end - 1) ?? 0) > 0xffff) end--;
						}
						if (end === offset && end < text.length)
							throw new Error("Note metadata exceeds page budget");
						const slice = text.slice(offset, end);
						const hasMore = end < text.length;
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
						const offset = args.offset ?? 0;
						let total = 0;
						for (const file of [...catalog.files].sort(compareNotesForBrowse)) {
							const text = (await tx.doc(NoteFile, owner, file.path, null))
								.text;
							const folded = text.toLowerCase();
							if (
								!folded.includes(needle) &&
								!file.path.toLowerCase().includes(needle)
							)
								continue;
							if (total++ < offset || hits.length > BROWSE_LIMIT) continue;
							const snippet =
								buildSearchSnippets(text, folded, needle).snippets[0] ??
								text.slice(0, 140).replace(/\s+/g, " ").trim();
							hits.push({ ...toSummary(file), snippet });
						}
						return notePage("hits", hits, offset, { total });
					}
					case "write":
					case "append": {
						const window = await ensureWindow(tx, api.conversationId, now());
						if (!args.path) throw new Error(`notes ${action} requires path`);
						const path = normalizeNotePath(args.path);
						const content = args.content ?? "";
						const body = await tx.doc(NoteFile, api.conversationId, path, null);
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
			}, context);
			const result = await run.catch(async (error: unknown) => {
				if (
					(action === "write" || action === "append") &&
					!context.abortSignal?.aborted
				)
					await api.commit(async (tx) => {
						const catalog = await tx.doc(NotesState, api.conversationId);
						catalog.failedWrite = api.taskId;
					}, context);
				throw error;
			});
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
	compactionInstructions?: string,
) {
	const tailLines: string[] = [];
	if (tail !== "off") {
		const round = await checkpointRound(tx, id, window, catalog);
		if (!round) throw new Error("The checkpoint is no longer available.");
		const entries: Awaited<ReturnType<Tx["scanEntries"]>>["items"][number][] =
			[];
		let cursor: Cursor | undefined;
		do {
			const page = await tx.scanEntries(
				{ conversationId: id, order: "descending", minEntryId: round },
				64,
				cursor,
			);
			entries.push(...page.items);
			cursor = page.next;
		} while (cursor !== undefined);
		// Durable handoffs accept text, not transcript entries. Only describe calls
		// with a complete result group; never copy private reasoning or binary data.
		entries.reverse();
		const picked: string[] = [];
		const add = (role: string, text: string) => {
			if (!text.trim()) return;
			const limit = tail === "full" ? 1200 : 320;
			const clipped = text.length > limit ? text.slice(0, limit) + "…" : text;
			picked.push("- **" + role + "**: " + clipped.replace(/\n+/g, " "));
		};
		for (const [index, entry] of entries.entries()) {
			const role = entryRole(entry);
			if (role) add(role, entryText(entry));
			const assistant = entry.model?.[0];
			if (tail !== "full" || assistant?.role !== "assistant") continue;
			const calls = assistant.content.filter(
				(part) => part.type === "toolCall",
			);
			if (!calls.length) continue;
			const results = new Map<string, string>();
			for (const next of entries.slice(index + 1)) {
				if (entryRole(next)) break;
				const result = next.model?.[0];
				if (
					result?.role === "toolResult" &&
					calls.some(
						(call) =>
							call.id === result.toolCallId && call.name === result.toolName,
					)
				)
					results.set(result.toolCallId, entryText(next));
			}
			if (results.size === calls.length)
				for (const call of calls)
					add(
						call.name,
						JSON.stringify(call.arguments) + " → " + results.get(call.id),
					);
		}
		if (picked.length)
			tailLines.push(
				"",
				"## Recent context",
				...picked.slice(tail === "full" ? -10 : -6),
			);
	}
	const nextNumber = window.number + 1;

	const noteList = [...catalog.files]
		.sort((a, b) => b.updatedAt - a.updatedAt)
		.map((f) => `- \`${f.path}\` (${f.lines} lines, ${f.bytes} bytes)`);
	const lines = [
		`# Context Rollover #${nextNumber}`,
		"",
		compactionInstructions?.trim() ||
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
		taskCompletionRollover: boolean;
	} = () => ({
		rolloverTail: "off",
		newWindowRequests: "unrestricted",
		taskCompletionRollover: false,
	}),
): HarnessTool {
	const completion = getOptions().taskCompletionRollover;
	return defineTool({
		name: NEW_CONTEXT_TOOL,
		direct: true,
		// Cells may call it too. PCC leaves it out of their listings, as the TUI does.
		description:
			"Start fresh window after saving notes. Call directly, not from Code Mode",
		parameters: obj({
			...(completion
				? { resume: opt({ ...bool(), description: RESUME_DESCRIPTION }) }
				: {}),
		}),
		replay: "unsafe",
		execute: async (args, api, context) => {
			const opts = getOptions();
			if (opts.newWindowRequests === "off") {
				throw new Error(
					"Agent-initiated context rollover is disabled in Comms settings.",
				);
			}
			let nested = false;
			const seed = await api.commit(async (tx) => {
				const caller = await callingTool(tx, api.conversationId, api.taskId);
				nested = caller?.nested ?? false;
				// Durable drops a nested call's control. Only PCC passes the handoff on.
				if (nested && caller?.name !== "exec" && caller?.name !== "wait")
					throw new Error(
						"Rollover unavailable in this call. Save notes, then call new_context directly.",
					);
				const window = await ensureWindow(tx, api.conversationId, now());
				const catalog = await tx.doc(NotesState, api.conversationId);
				if (nested && catalog.failedWrite !== undefined) {
					const failed = await callingTool(
						tx,
						api.conversationId,
						catalog.failedWrite,
					);
					if (failed && failed.task === caller?.task)
						throw new Error(
							"A notes write failed in this cell. Save current state successfully, then call new_context.",
						);
				}
				if (!(await freshForRequest(tx, api.conversationId, window, catalog))) {
					throw new Error(
						"Save current state via notes in this or the immediately preceding tool round before new_context.",
					);
				}
				if (args.resume === false) {
					if (!opts.taskCompletionRollover)
						throw new Error(
							"Task-completion rollover is disabled in Comms settings.",
						);
					const first = (await tx.doc(LiveDoc, api.conversationId)).run?.first;
					if (!first)
						throw new Error("No active run for task-completion rollover.");
					const state = await tx.doc(WindowState, api.conversationId);
					state.completion = { first, task: api.taskId };
					return;
				}
				return handoffText(
					tx,
					api.conversationId,
					window,
					catalog,
					opts.rolloverTail,
				);
			}, context);
			if (seed === undefined)
				return {
					output: [
						{
							type: "text",
							text: "Finish your reply now. Context will roll over after your answer.",
						},
					],
				};
			return {
				output: [
					{
						type: "text",
						text: "Rolling over to a fresh context window with saved note paths.",
					},
				],
				...(nested
					? { details: { handoff: seed } }
					: { control: { handoff: seed } }),
			};
		},
	});
}

// Durable takes the request cut before hooks. Persist once per window and
// project the same message into any attempt whose cut predates the entry.
export function createWindowHook(
	getConversation: (
		id: ConversationId,
		context: Context,
	) => Promise<Conversation | undefined>,
	nameOf: (id: ConversationId) => string | undefined,
) {
	return hook(GenerationTask, {
		async beforeRequest(request, api, context) {
			const agent = await api.agent(context);
			if (
				![...agent.callable, ...agent.tools].some(
					(tool) => tool.name === NOTES_TOOL,
				)
			)
				return;
			const id = api.conversationId;
			const conv = await getConversation(id, context);
			if (!conv) return;
			const message = await conv.commit(async (tx) => {
				const now = api.now();
				const window = await ensureWindow(tx, id, now);
				const state = await tx.doc(WindowState, id);
				if (state.startup !== undefined)
					return (await tx.entry(state.startup))?.model?.[0];
				const { files } = await tx.doc(NotesState, id);
				const paths = [...files]
					.sort(compareNotesForBrowse)
					.slice(0, 5)
					.map((f) => f.path);
				const name = nameOf(id);
				const content = [
					WINDOW_GUIDANCE,
					"",
					"<context_window>",
					"Context window " + window.number,
					...(name ? ["Agent name: " + name] : []),
					paths.length
						? "Recent notes at startup: " + paths.join(", ").slice(0, 4000)
						: "No saved notes at startup.",
					"</context_window>",
				].join("\n");
				const startup = { role: "system" as const, content, timestamp: now };
				const entry = await tx.appendEntry(WindowEntry, id, {
					data: { number: window.number },
					model: [startup],
				});
				state.startup = entry.id;
				return startup;
			}, context);
			if (
				message?.role === "system" &&
				!request.messages.some(
					(m) =>
						m.role === "system" &&
						m.timestamp === message.timestamp &&
						m.content === message.content,
				)
			)
				return { messages: [...request.messages, message] };
		},
	});
}

/** Stable Notes guidance, independent of the changing file catalogue. */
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
	return section("notes", () => {
		const opts = getOptions();
		const lines = [
			NOTES_ROUTING_GUIDELINE,
			...(opts.manual
				? [
						"Before new_context, save via notes in the same or immediately preceding tool round. Wait for successful write",
					]
				: []),
			...(opts.manual && opts.taskCompletionRollover
				? [
						"Entire request complete→optional new_context({resume:false}) before final reply. Next turn starts fresh",
					]
				: []),
			...(opts.shareSubagentContext
				? [
						"Shared notes and history: list/read/search with agent: main or active subagent name. Local writes only",
					]
				: []),
		];
		return lines.join("\n");
	});
}

/** Checkpoint pressure and repeating task-boundary reminders. */
export function createReminderHook(
	getOptions: () =>
		| { interval: number; taskCompletionRollover: boolean }
		| undefined,
	getConversation: (
		id: ConversationId,
		context: Context,
	) => Promise<Conversation | undefined>,
	now: () => number = Date.now,
) {
	async function remind(
		assistant: EntryId,
		api: HookApi,
		context: Context,
		answeredRunFirst?: EntryId,
	) {
		const options = getOptions();
		if (!options || context.abortSignal?.aborted) return;
		const msg = (await api.entry(assistant, context))?.model?.[0];
		if (
			msg?.role !== "assistant" ||
			["error", "length", "aborted"].includes(msg.stopReason)
		)
			return;
		// Roam registers models under a provider Thing ID. The assistant
		// message may instead carry the transport's pi-ai provider name.
		const agent = await api.agent(context);
		const selected = agent.model;
		const model =
			selected?.modelId === msg.model
				? selected
				: { provider: msg.provider, modelId: msg.model };
		const size =
			api.models.getModel(model.provider, model.modelId)?.contextWindow ?? 0;
		const used = Math.min(size, usedTokens(msg.usage));
		if (!Number.isFinite(size) || size <= 0 || !Number.isFinite(used)) return;
		const progress = reminderProgress(
			used,
			size,
			answeredRunFirst === undefined ? options.interval : 0,
		);
		if (!progress.level && !progress.milestone) return;
		if (
			!agent.tools.some((tool) => tool.name === NEW_CONTEXT_TOOL) ||
			![...agent.tools, ...agent.callable].some(
				(tool) => tool.name === NOTES_TOOL,
			)
		)
			return;
		const conv = await getConversation(api.conversationId, context);
		if (!conv) return;
		await conv.commit(async (tx) => {
			const window = await ensureWindow(tx, api.conversationId, now());
			const state = await tx.doc(WindowState, api.conversationId);
			const reminder = nextReminder(
				progress,
				state.checkpointLevel ?? 0,
				state.taskBoundaryMilestone ?? 0,
			);
			if (!reminder) return;
			// Answer freshness covers the completed run, not just new_context's preceding round.
			if (answeredRunFirst !== undefined) {
				const catalog = await tx.doc(NotesState, api.conversationId);
				const round = await checkpointRound(
					tx,
					api.conversationId,
					window,
					catalog,
				);
				if (round && round >= answeredRunFirst) return;
			}
			const { level } = reminder;
			let text: string;
			if (reminder.kind !== "task-boundary") {
				state.checkpointLevel = level;
				text = renderPressureReminder(
					Math.round(((size - used) / size) * 1000) / 10,
					level === 90,
				);
			} else {
				state.taskBoundaryMilestone = reminder.milestone;
				const catalog = await tx.doc(NotesState, api.conversationId);
				text = renderTaskBoundaryReminder(
					used,
					size,
					Boolean(await completedWindowSave(tx, window, catalog)),
					options.taskCompletionRollover,
				);
			}
			await tx.appendEntry(AdvisoryEntry, api.conversationId, {
				data: {
					windowId: window.id,
					level,
					...(reminder.kind === "task-boundary"
						? { threshold: reminder.milestone }
						: {}),
					observedAt: now(),
				},
				model: [{ role: "system", content: text, timestamp: now() }],
			});
		}, context);
	}
	return hook(GenerationTask, {
		async afterTools(assistant, results, api, context) {
			if (results.length) await remind(assistant, api, context);
		},
		async afterRun(run, api, context) {
			if (run.reason === "answer")
				await remind(run.answer, api, context, run.first);
		},
	});
}
