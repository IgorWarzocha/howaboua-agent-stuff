import {
	AssistantEntry,
	BACKGROUND_CONTEXT,
	type Context,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	INPUT_ENTRY,
	inputAuthor,
	type InputAuthor,
	saidParts,
} from "@earendil-works/pi-roam/v1/harness";
import type {
	Conversation,
	EntryRecord,
	SubmissionId,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import type { VoiceSession } from "./provider.ts";

import { VoiceCallEntry } from "./contract.ts";

// Passive writes join the next safe model boundary without starting a turn.
// Hangup aborts the transport, not the conversation write.
export async function callNotice(
	target: Conversation,
	person: string,
	name: string,
	state: "active" | "ended",
) {
	const status =
		state === "active"
			? "The realtime voice session has started. Handle user requests normally."
			: "The realtime voice session has closed. Resume normal conversation, tool use, and formatting appropriate for the task at hand.";
	const content =
		'<realtime_voice_session state="' +
		state +
		'" person="' +
		person +
		'">\n' +
		status +
		" This lifecycle event carries no task.\n</realtime_voice_session>";
	await target.submit(
		{
			type: "write",
			entry: {
				kind: VoiceCallEntry.kind,
				data: { state, name },
				model: [{ role: "system", content, timestamp: Date.now() }],
			},
		},
		BACKGROUND_CONTEXT,
	);
}

function reply(entry: EntryRecord | undefined) {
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

// Only what people said and Pi answered. Never expand mentions, tools or thinking.
export async function voiceHistory(target: Conversation, ctx: Context) {
	return target.commit(async (tx) => {
		const query = { conversationId: target.id, order: "descending" as const };
		let page = await tx.scanEntries(query, 100);
		const parts: string[] = [];
		history: for (;;) {
			for (const entry of page.items) {
				if (entry.kind === "pi.reset" || entry.kind === "pi.compaction") {
					const msg = entry.model?.[0];
					if (msg?.role === "user") {
						const text =
							typeof msg.content === "string"
								? msg.content
								: msg.content
										.map((part) => (part.type === "text" ? part.text : ""))
										.join("");
						if (text.trim()) {
							parts.push("Earlier context: " + text);
							break history;
						}
					}
					if (entry.kind === "pi.reset") break history;
					continue;
				}
				const answer = reply(entry);
				if (answer) parts.push("Pi: " + answer);
				else if (
					entry.kind === INPUT_ENTRY &&
					inputAuthor(entry)?.kind === "person"
				) {
					const message = entry.model?.[0];
					if (message?.role !== "user" || !Array.isArray(message.content))
						continue;
					const text = saidParts(message.content, entry)
						.map((part) => (part.type === "text" ? part.text : ""))
						.join("")
						.trim();
					if (text) parts.push("Person: " + text);
				}
			}
			if (!page.next) break;
			page = await tx.scanEntries(query, 100, page.next);
		}
		return parts.reverse().join("\n");
	}, ctx);
}

async function answerFor(open: OpenHarness, id: SubmissionId, ctx: Context) {
	const handle = await open.durable.submission(id, ctx);
	const result = await handle?.wait(ctx);
	if (result?.type !== "input" || result.status !== "done")
		return "Pi did not complete the request. Check the conversation.";
	const text = await open.durable.commit(
		async (tx) => reply(await tx.entry(result.answer)),
		ctx,
	);
	return text || "Pi finished without a text answer. Check the conversation.";
}

export function taskDelivery(
	open: OpenHarness,
	conversation: ConversationKey,
	author: InputAuthor,
	ctx: Context,
	active: () => VoiceSession | undefined,
	report: (pending: number) => void,
) {
	let pending = 0;
	return async (text: string, delegationId?: string) => {
		if (!active() || !text.trim() || text.length > 100000)
			throw new Error("Voice task unavailable");
		const id = await open.submit(
			conversation,
			{ author, text, requestId: uuidv7(), whenBusy: "steer" },
			ctx,
		);
		// The submission belongs to the conversation even if the caller hangs up.
		// Cancel only our wait. Correlate by submission, never the latest reply.
		if (++pending === 1) active()?.busy?.(true);
		report(pending);
		void answerFor(open, id, ctx)
			.catch(() => "Check the conversation for Pi’s answer.")
			.then((answer) => {
				if (--pending === 0) active()?.busy?.(false);
				report(pending);
				active()?.outcome?.(answer, delegationId);
			});
		return "Pi accepted the request.";
	};
}
