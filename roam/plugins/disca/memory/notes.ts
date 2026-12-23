import {
	type ConversationId,
	type Cursor,
	defineDoc,
	defineDocFamily,
	type EntryId,
	type EntryRecord,
	type TaskId,
	type Tx,
	UserEntry,
} from "@earendil-works/pi-roam/v1/worker";
import { drawnInput, INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import { notesHome } from "./home.ts";
import { normalizeRelativeNotePath } from "../shared/agent-comms-core/note-paths.ts";

type Note = {
	path: string;
	bytes: number;
	lines: number;
	createdAt: number;
	updatedAt: number;
};

const often = (
	_value: unknown,
	_ops: unknown,
	{ deltasSinceBase }: { deltasSinceBase: number },
) => deltasSinceBase >= 64;

// The kinds and shapes Comms stores. An agent keeps its notes when it moves between the two.
export const Notes = defineDoc<{
	files: Note[];
	totalBytes: number;
	lastWrite?: {
		path?: string;
		windowId: string;
		userEntry: EntryId | null;
		taskId: TaskId;
		updatedAt: number;
	};
}>({
	kind: "howaboua.context.notes-state",
	version: 1,
	scope: "conversation",
	checkpointWhen: often,
	history: "rewindable",
	fork: "asOf",
	initial: () => ({ files: [], totalBytes: 0 }),
});
export const NoteText = defineDocFamily<{ text: string }, null>({
	kind: "howaboua.context.note-file",
	version: 1,
	family: true,
	scope: "conversation",
	checkpointWhen: often,
	history: "rewindable",
	fork: "asOf",
	initial: () => ({ text: "" }),
});

export function notePath(raw: string) {
	const path = raw.trim().replaceAll("\\", "/");
	if (path.startsWith("/") && !path.startsWith("/notes/"))
		throw new Error("Use a relative path or one starting with /notes/");
	return "/notes/" + normalizeRelativeNotePath(path.replace(/^\/notes\//, ""));
}

export const newestFirst = (a: Note, b: Note) =>
	b.updatedAt - a.updatedAt || a.path.localeCompare(b.path);

/** Something that asks for work: a person, or a plugin speaking for one. */
export const isInput = (entry: EntryRecord) =>
	entry.kind === UserEntry.kind ||
	entry.kind === INPUT_ENTRY ||
	drawnInput(entry) !== undefined;

export async function latestInput(tx: Tx, id: ConversationId) {
	let cursor: Cursor | undefined;
	do {
		const page = await tx.scanEntries(
			{ conversationId: id, order: "descending" },
			64,
			cursor,
		);
		const entry = page.items.find(isInput);
		if (entry) return entry.id;
		cursor = page.next;
	} while (cursor !== undefined);
	return null;
}

/** `id` is who writes. The note itself goes where that conversation's notes live, the proof of saving stays with it. */
export async function saveNote(
	tx: Tx,
	id: ConversationId,
	taskId: TaskId,
	path: string,
	change: (text: string) => string,
	now: number,
	checkpoint = true,
) {
	const home = await notesHome(tx, id);
	const notes = await tx.doc(Notes, home);
	const own = await tx.doc(Notes, id);
	const body = await tx.doc(NoteText, home, path, null);
	const text = change(body.text);
	const before = notes.files.find((note) => note.path === path);
	const note: Note = {
		path,
		bytes: Buffer.byteLength(text),
		lines: text ? text.split("\n").length : 0,
		createdAt: before?.createdAt ?? now,
		updatedAt: now,
	};
	body.text = text;
	notes.files = [...notes.files.filter((other) => other.path !== path), note];
	notes.totalBytes += note.bytes - (before?.bytes ?? 0);
	if (checkpoint && text.trim())
		own.lastWrite = {
			path,
			windowId: String((await tx.latestHeadMarker(id))?.id ?? ""),
			userEntry: await latestInput(tx, id),
			taskId,
			updatedAt: now,
		};
	else if (own.lastWrite?.path === path) delete own.lastWrite;
	return { note, created: !before };
}

export async function deleteNote(tx: Tx, id: ConversationId, path: string) {
	const home = await notesHome(tx, id);
	const notes = await tx.doc(Notes, home);
	const own = await tx.doc(Notes, id);
	const before = notes.files.find((note) => note.path === path);
	if (!before) return false;
	(await tx.doc(NoteText, home, path, null)).text = "";
	notes.files = notes.files.filter((note) => note.path !== path);
	notes.totalBytes = Math.max(0, notes.totalBytes - before.bytes);
	if (own.lastWrite?.path === path) delete own.lastWrite;
	return true;
}

/** Whether a note was saved since the latest input, so nothing since is lost by starting fresh. */
export async function savedForInput(tx: Tx, id: ConversationId) {
	const { lastWrite } = await tx.doc(Notes, id);
	return !!lastWrite && lastWrite.userEntry === (await latestInput(tx, id));
}
