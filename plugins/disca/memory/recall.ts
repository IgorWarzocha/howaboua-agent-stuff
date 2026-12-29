import { int, obj, oneOf, opt, str, unknown } from "@earendil-works/pi-roam/v1";
import {
	AssistantEntry,
	type ConversationId,
	type Cursor,
	type EntryId,
	type EntryRecord,
	type TaskId,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	type HarnessTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { MAX_READ_BYTES, textPage } from "../shared/agent-comms-core/paging.ts";
import { minuteTimestamp } from "../shared/agent-comms-core/timestamps.ts";
import { runStart } from "../turns/origin.ts";
import { NapEnd, NapInput } from "../naps/state.ts";
import { DreamMind, notesHome, ThreadMinds } from "./home.ts";
import { isInput, Notes, NoteText } from "./notes.ts";
import { jsonResult } from "./result.ts";

const EXCERPT = 700;

type Said = { id: EntryId; role: "you" | "them"; text: string; at: number };
type Match = {
	from: "chat" | "notes";
	id?: number;
	role?: string;
	path?: string;
	/** The thread it was said in. */
	thread?: string;
	at: number;
	text: string;
	score: number;
};

function said(entry: EntryRecord): Said | undefined {
	const message = entry.model?.[0];
	const role =
		entry.kind === AssistantEntry.kind
			? "you"
			: isInput(entry)
				? "them"
				: undefined;
	if (!message || !role || message.role === "system") return;
	const { content } = message;
	const text =
		typeof content === "string"
			? content
			: content
					.flatMap((part) => (part.type === "text" ? part.text : []))
					.join("\n");
	return text.trim()
		? { id: entry.id, role, text, at: message.timestamp }
		: undefined;
}

async function lastAnswer(
	tx: Tx,
	conversationId: ConversationId,
	taskId: TaskId,
) {
	const first = await runStart(tx, conversationId, taskId);
	if (!first) return;
	let cursor: Cursor | undefined;
	do {
		const page = await tx.scanEntries(
			{
				conversationId,
				order: "descending",
				maxEntryId: (first - 1) as EntryId,
			},
			64,
			cursor,
		);
		const answer = page.items.find((entry) => AssistantEntry.is(entry));
		if (answer) return answer.id;
		cursor = page.next;
	} while (cursor !== undefined);
	return (first - 1) as EntryId;
}

/** Whether an answer belongs to a private nap: its input comes before it, with nothing of anybody else between. */
async function fromNap(tx: Tx, entry: EntryRecord) {
	let cursor: Cursor | undefined;
	do {
		const page = await tx.scanEntries(
			{
				conversationId: entry.conversationId,
				order: "descending",
				maxEntryId: entry.id,
			},
			64,
			cursor,
		);
		for (const item of page.items) {
			if (item.kind === NapInput.kind) return true;
			if (item.kind === NapEnd.kind || isInput(item)) return false;
		}
		cursor = page.next;
	} while (cursor !== undefined);
	return false;
}

/** A day (2026-06-21) or a moment in UTC. `end`: through the end of that day. */
function moment(value: string, end = false) {
	const day = /^\d{4}-\d{2}-\d{2}$/.test(value);
	const at = Date.parse(day ? value + "T00:00Z" : value);
	if (!Number.isFinite(at))
		throw new Error("Use a UTC date such as 2026-06-21 or 2026-06-21T14:00Z");
	return end && day ? at + 86_400_000 - 1 : at;
}

/** Every word has to be there. The exact phrase ranks higher. */
function matcher(query: string) {
	const phrase = query.trim().toLowerCase();
	const words = [...new Set(phrase.match(/[\p{L}\p{N}_-]+/gu) ?? [phrase])];
	return (text: string) => {
		if (!phrase) return { score: 0, at: 0 };
		const folded = text.toLowerCase();
		const whole = folded.indexOf(phrase);
		if (whole >= 0) return { score: 2, at: whole };
		if (!words.every((word) => folded.includes(word))) return;
		return { score: 1, at: folded.indexOf(words[0]!) };
	};
}

function excerpt(text: string, at: number) {
	const start = Math.max(0, Math.min(at - 200, text.length - EXCERPT));
	const end = Math.min(text.length, start + EXCERPT);
	return (
		(start ? "…" : "") +
		text.slice(start, end).toWellFormed() +
		(end < text.length ? "…" : "")
	);
}

type Place = { id: ConversationId; thread?: string; from?: EntryId };

/** The main conversation and every thread. A thread inherits the main one's past, so only what it added itself counts. */
async function places(
	tx: Tx,
	current: ConversationId,
	main: ConversationId | undefined,
): Promise<Place[]> {
	// A delegated task can inherit a transcript, never a live search of the resident's rooms.
	const home = await notesHome(tx, current);
	if (
		current !== main &&
		home === current &&
		!(await tx.doc(DreamMind, current)).dream
	)
		return [{ id: current }];
	const threads = (await tx.doc(ThreadMinds)).items.map(
		({ conversation, name, from }) => ({
			id: conversation,
			thread: name,
			from,
		}),
	);
	const first = main ?? home;
	return [
		{ id: first },
		...threads,
		...(current === first || threads.some(({ id }) => id === current)
			? []
			: [{ id: current }]),
	];
}

export const recall = (main: () => ConversationId | undefined): HarnessTool =>
	defineTool({
		name: "recall",
		direct: true,
		description:
			"Search your chat and notes. The resident also searches its Discord rooms and threads. from without a query→oldest first from that day. id→the whole message",
		parameters: obj({
			query: opt(str({ max: 500 })),
			source: opt(oneOf("all", "chat", "notes")),
			from: opt({ ...str({ max: 40 }), description: "UTC day, 2026-06-21" }),
			to: opt({ ...str({ max: 40 }), description: "UTC day, included" }),
			limit: opt(int({ min: 1, max: 25 })),
			id: opt(int({ min: 1, max: Number.MAX_SAFE_INTEGER })),
			skip: opt({
				...int({ min: 0, max: Number.MAX_SAFE_INTEGER }),
				description: "next, from the page before",
			}),
		}),
		structuredOutputSchema: unknown(),
		replay: "safe",
		execute: async (args, api, context) => {
			const skip = args.skip ?? 0;
			if (args.id !== undefined) {
				const entry = await api.commit(async (tx) => {
					const found = await tx.entry(args.id as EntryId);
					if (!found || (await fromNap(tx, found))) return;
					const here = await places(tx, api.conversationId, main());
					return here.some(({ id }) => id === found.conversationId)
						? found
						: undefined;
				}, context);
				const item = entry && said(entry);
				if (!item) throw new Error("No message " + args.id);
				const { end } = textPage(
					item.text,
					Math.min(skip, item.text.length),
					MAX_READ_BYTES,
					true,
				);
				return jsonResult({
					id: item.id,
					role: item.role,
					at: minuteTimestamp(item.at),
					text: item.text.slice(skip, end),
					...(end < item.text.length ? { next: end } : {}),
				});
			}
			const find = matcher(args.query ?? "");
			const from = args.from ? moment(args.from) : -Infinity;
			const to = args.to ? moment(args.to, true) : Infinity;
			const within = (at: number) => at >= from && at <= to;
			const forward = !args.query?.trim() && args.from !== undefined;
			const wanted = skip + (args.limit ?? 10);
			const found: Match[] = [];

			if (args.source !== "notes") {
				const { all, answered } = await api.commit(
					async (tx) => ({
						all: await places(tx, api.conversationId, main()),
						// Everything since the last answer is what asked for this search. It would only find itself.
						answered: await lastAnswer(tx, api.conversationId, api.taskId),
					}),
					context,
				);
				for (const place of all) {
					const range = {
						...(place.from === undefined ? {} : { minEntryId: place.from }),
						...(answered && place.id === api.conversationId
							? { maxEntryId: answered }
							: {}),
					};
					let cursor: Cursor | undefined;
					let past = false;
					let hits = 0;
					// Between a nap's input and its end everything is private. Newest first, the end comes first.
					let nap = false;
					do {
						context.abortSignal?.throwIfAborted();
						// A commit per page. A long history never holds up the conversation.
						const page = await api.commit(
							(tx) =>
								tx.scanEntries(
									{
										conversationId: place.id,
										order: forward ? "ascending" : "descending",
										...range,
									},
									512,
									cursor,
								),
							context,
						);
						for (const entry of page.items) {
							if (entry.conversationId !== place.id) {
								// Newest first, everything from here on is inherited.
								past ||= !forward;
								continue;
							}
							if (entry.kind === NapInput.kind || entry.kind === NapEnd.kind)
								nap = (entry.kind === NapInput.kind) === forward;
							const item = nap ? undefined : said(entry);
							if (!item) continue;
							past = forward ? item.at > to : item.at < from;
							if (!within(item.at)) continue;
							const hit = find(item.text);
							if (!hit) continue;
							hits++;
							found.push({
								from: "chat",
								...(place.thread === undefined ? {} : { thread: place.thread }),
								id: item.id,
								role: item.role,
								at: item.at,
								text: excerpt(item.text, hit.at),
								score: hit.score,
							});
						}
						cursor = page.next;
						// Without words to rank by, the first ones are the answer.
					} while (
						cursor !== undefined &&
						!past &&
						(args.query?.trim() || hits <= wanted)
					);
				}
			}
			if (args.source !== "chat")
				await api.commit(async (tx) => {
					const id = await notesHome(tx, api.conversationId);
					for (const { path, updatedAt } of (await tx.doc(Notes, id)).files) {
						if (!within(updatedAt)) continue;
						const { text } = await tx.doc(NoteText, id, path, null);
						const hit = find(text);
						if (hit)
							found.push({
								from: "notes",
								path,
								at: updatedAt,
								text: excerpt(text, hit.at),
								score: hit.score,
							});
					}
				}, context);

			found.sort(
				(a, b) => b.score - a.score || (forward ? a.at - b.at : b.at - a.at),
			);
			return jsonResult({
				results: found
					.slice(skip, wanted)
					.map(({ score: _score, at, ...match }) => ({
						...match,
						at: minuteTimestamp(at),
					})),
				...(wanted < found.length ? { next: wanted } : {}),
			});
		},
	});
