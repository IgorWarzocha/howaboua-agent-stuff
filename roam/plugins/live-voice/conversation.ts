import { isDeepStrictEqual } from "node:util";
import {
	AssistantEntry,
	BACKGROUND_CONTEXT,
	type Context,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	drawnInput,
	INPUT_ENTRY,
	inputAuthor,
	type InputAuthor,
	saidParts,
} from "@earendil-works/pi-roam/v1/harness";
import {
	type Conversation,
	type Cursor,
	type EntryDraft,
	type EntryId,
	type EntryRecord,
	type Message,
	recordUsage,
	type SubmissionId,
	type Usage,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import type { VoiceSession } from "./provider.ts";

import {
	type VoiceArrival,
	VoiceCallEntry,
	VoiceRequestEntry,
	VoiceTailEntry,
	VoiceTurnEntry,
} from "./contract.ts";

function escapeXml(text: string) {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;");
}

/** The text of a finished answer. Empty for progress and failed runs. */
export function reply(entry: EntryRecord | undefined) {
	if (!entry || !AssistantEntry.is(entry)) return "";
	const message = entry.model?.[0];
	if (
		message?.role !== "assistant" ||
		(message.stopReason !== "stop" && message.stopReason !== "length")
	)
		return "";
	return message.content
		.map((part) => (part.type === "text" ? part.text : ""))
		.join("")
		.trim();
}

/**
 * Saves a call as it happens, in order. Writes join the next safe model boundary
 * without starting a turn. Hanging up ends the call, not the writes.
 */
export function callRecord(
	target: Conversation,
	person: string,
	name: string,
	/** What passes the caller back, when they were passed here. */
	wayBack?: object,
) {
	let written = Promise.resolve();
	// The greeting can finish before the page confirms the call.
	let early: EntryDraft[] | undefined = [];
	function place(entry: EntryDraft) {
		return (written = written
			.then(async () => {
				await target.submit({ type: "write", entry }, BACKGROUND_CONTEXT);
			})
			.catch((error) => console.error("Live Voice record failed", error)));
	}
	function write(entry: EntryDraft) {
		if (early) early.push(entry);
		else void place(entry);
	}
	return {
		notice(state: "active" | "ended", arrival?: VoiceArrival) {
			const status =
				state === "active"
					? (arrival
							? "The caller was passed here from " +
								JSON.stringify(arrival.from.name) +
								". If they ask to go back, call transfer_call with " +
								JSON.stringify(wayBack) +
								". "
							: "The realtime voice session has started. ") +
						"Handle user requests normally."
					: "The realtime voice session has closed. Resume normal conversation, tool use, and formatting appropriate for the task at hand.";
			const content =
				'<realtime_voice_session state="' +
				state +
				'" person="' +
				person +
				'">\n' +
				status +
				" This lifecycle event carries no task.\n</realtime_voice_session>";
			const placed = place({
				kind: VoiceCallEntry.kind,
				data: { state, name, ...(arrival ? { from: arrival.from.name } : {}) },
				model: [
					{ role: "system", content, timestamp: Date.now() },
					// Another agent wrote the note, so it never speaks as the system.
					...(arrival?.note.trim()
						? [
								{
									role: "user" as const,
									content:
										"<call_note>\n" +
										escapeXml(arrival.note.trim()) +
										"\n</call_note>",
									timestamp: Date.now(),
								},
							]
						: []),
				],
			});
			const waiting = early;
			early = undefined;
			for (const entry of waiting ?? []) void place(entry);
			return placed;
		},
		said(role: "user" | "assistant", text: string) {
			if (text.trim())
				write({
					kind: VoiceTurnEntry.kind,
					data: { role, name, text: text.trim() },
				});
		},
		overheard(content: string) {
			write({
				kind: VoiceTailEntry.kind,
				data: null,
				model: [{ role: "system", content, timestamp: Date.now() }],
			});
		},
		async spent(model: string, usage: Usage) {
			await target
				.commit(
					(tx) => recordUsage(tx, target.id, "models", model, usage),
					BACKGROUND_CONTEXT,
				)
				.catch((error) => console.error("Live Voice usage failed", error));
		},
	};
}

const SUMMARY = /<summary>\n([\s\S]*)\n<\/summary>\s*$/;
// Howaboua Codex leaves this where only Codex can read the older messages.
const ENCRYPTED = "[OpenAI native compaction checkpoint ";

function messageText({ content }: Message) {
	const text =
		typeof content === "string"
			? content
			: content
					// Messages carried past a compaction keep Roam's sender block.
					.map((part) =>
						part.type === "text" && !/^<sender [^>]*\/>$/.test(part.text)
							? part.text
							: "",
					)
					.join("");
	return text.trim();
}

/** What one entry adds to the voice context. Never mentions, tools or thinking. */
function spokenLines(entry: EntryRecord, messages: readonly Message[]) {
	if (VoiceTurnEntry.is(entry)) {
		const { role, text } = entry.data;
		return [
			"Earlier call, " + (role === "user" ? "person: " : "voice: ") + text,
		];
	}
	const request =
		entry.kind === VoiceRequestEntry.kind && drawnInput(entry)?.data;
	if (request)
		return ["Person: " + String((request as { text?: unknown }).text ?? "")];
	const answer = reply(entry);
	if (answer) return ["Agent: " + answer];
	if (entry.kind === INPUT_ENTRY) {
		const [message] = messages;
		const author = inputAuthor(entry);
		if (!author || message?.role !== "user" || !Array.isArray(message.content))
			return [];
		const text = saidParts(message.content, entry)
			.map((part) => (part.type === "text" ? part.text : ""))
			.join("")
			.trim();
		if (!text) return [];
		return [
			(author.kind === "person" ? "Person" : "Agent " + author.name) +
				": " +
				text,
		];
	}
	return [];
}

/** Messages a rollover copied out of their original entries. */
function carriedLines(messages: readonly Message[]) {
	return messages.flatMap((message) => {
		const text = messageText(message);
		if (!text) return [];
		if (message.role === "user") return ["Person: " + text];
		return message.role === "assistant" && message.stopReason === "stop"
			? ["Agent: " + text]
			: [];
	});
}

/** The start of a context: its summary or handoff, then what it carried over. */
function openingLines([first, ...carried]: readonly Message[]) {
	const text = first?.role === "user" ? messageText(first) : "";
	return [
		...(text ? ["Earlier context: " + (SUMMARY.exec(text)?.[1] ?? text)] : []),
		...carriedLines(carried),
	];
}

/** Follows the context Pi has now, so a compaction or fresh context applies here too. */
export async function voiceHistory(target: Conversation, ctx: Context) {
	const { head, entries, contributions } = await target.context(ctx);
	const lines = entries.flatMap((entry, at) => {
		const messages = contributions[at] ?? [];
		if (entry.id === head?.id) return openingLines(messages);
		// Edits replace what Pi reads. The entry itself keeps the original.
		return !entry.model || isDeepStrictEqual(messages, entry.model)
			? spokenLines(entry, messages)
			: carriedLines(messages);
	});
	if (head?.head !== undefined && lines[0]?.includes(ENCRYPTED))
		lines.splice(0, 1, ...(await originalLines(target, head.head, ctx)));
	return lines.join("\n");
}

/** Roam still has the messages behind an encrypted checkpoint. */
async function originalLines(
	target: Conversation,
	before: EntryId,
	ctx: Context,
) {
	return target.commit(async (tx) => {
		const groups: string[][] = [];
		let size = 0;
		let cursor: Cursor | undefined;
		do {
			const page = await tx.scanEntries(
				{
					conversationId: target.id,
					order: "descending",
					maxEntryId: before,
				},
				100,
				cursor,
			);
			for (const entry of page.items) {
				if (entry.id >= before) continue;
				const lines = entry.head
					? openingLines(entry.model ?? [])
					: spokenLines(entry, entry.model ?? []);
				const encrypted = lines[0]?.includes(ENCRYPTED);
				if (lines.length && !encrypted) groups.push(lines);
				size += lines.join("").length;
				if ((entry.head && !encrypted) || size > 200_000)
					return groups.reverse().flat();
			}
			cursor = page.next;
		} while (cursor !== undefined);
		return groups.reverse().flat();
	}, ctx);
}

/** Spoken requests Pi is working on, and the answers it gave them. */
export type SpokenTasks = { pending: number; answered: Set<EntryId> };

async function answerFor(
	open: OpenHarness,
	id: SubmissionId,
	tasks: SpokenTasks,
	ctx: Context,
) {
	const handle = await open.durable.submission(id, ctx);
	const result = await handle?.wait(ctx);
	if (result?.type !== "input" || result.status !== "done")
		return "Your agent did not complete the request. Ask the caller to check the conversation.";
	tasks.answered.add(result.answer);
	const text = await open.durable.commit(
		async (tx) => reply(await tx.entry(result.answer)),
		ctx,
	);
	return (
		text ||
		"Your agent finished without a text answer. Ask the caller to check the conversation."
	);
}

export function taskDelivery(
	open: OpenHarness,
	conversation: ConversationKey,
	author: InputAuthor,
	ctx: Context,
	active: () => VoiceSession | undefined,
	tasks: SpokenTasks,
	report: (pending: number) => void,
) {
	return async (text: string, delegationId?: string, spoken?: string) => {
		if (!active() || !text.trim() || text.length > 100000)
			throw new Error("Voice task unavailable");
		const id = await open.submit(
			conversation,
			{
				author,
				text,
				requestId: uuidv7(),
				whenBusy: "steer",
				...(spoken === undefined
					? {}
					: {
							entry: {
								kind: VoiceRequestEntry.kind,
								data: { text: spoken.trim() },
							},
						}),
			},
			ctx,
		);
		// The submission belongs to the conversation even if the caller hangs up.
		// Cancel only our wait. Correlate by submission, never the latest reply.
		if (++tasks.pending === 1) active()?.busy?.(true);
		report(tasks.pending);
		void answerFor(open, id, tasks, ctx)
			.catch(
				() =>
					"Your agent’s answer is in the conversation. Ask the caller to check it.",
			)
			.then((answer) => {
				if (--tasks.pending === 0) active()?.busy?.(false);
				report(tasks.pending);
				active()?.outcome?.(answer, delegationId);
			});
		return "Accepted.";
	};
}
