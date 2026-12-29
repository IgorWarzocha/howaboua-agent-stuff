import {
	INSTRUCTIONS,
	RETIRE,
	RENEW_AFTER_MS,
	utcMinute,
	persistentDeadline,
} from "../persistent/mode.ts";
import { type Context } from "@earendil-works/pi-roam/v1";
import {
	INPUT_ENTRY,
	inputAuthor,
	saidParts,
} from "@earendil-works/pi-roam/v1/harness";
import {
	type EntryId,
	type Harness,
	type HookApi,
	type Message,
	defineDoc,
	LiveDoc,
	type SubmissionId,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import type { PersistentContract } from "./contract.ts";

export function persistentDoc(kind: string) {
	return defineDoc<{
		enabled: boolean;
		first?: EntryId;
		started?: number;
	}>({
		kind,
		version: 1,
		scope: "session",
		initial: () => ({ enabled: false }),
		checkpointWhen: () => true,
	});
}

// Only inputs placed in this run count. History, queued follow-ups and sender
// tags in the text of a message must never turn Persistent on.
export async function agentRequestedPersistent(
	tx: Tx,
	inputs: readonly SubmissionId[],
) {
	for (const id of inputs) {
		const input = await tx.submission(id);
		if (input?.type !== "input" || input.status !== "placed") continue;
		const entry = await tx.entry(input.entry);
		if (entry?.kind !== INPUT_ENTRY || inputAuthor(entry)?.kind !== "agent")
			continue;
		const message = entry.model?.[0];
		if (message?.role !== "user" || !Array.isArray(message.content)) continue;
		const [said] = saidParts(message.content, entry);
		if (said?.type === "text" && /^\/persistent\s+\S/u.test(said.text))
			return true;
	}
	return false;
}

export async function persistentMessages(
	Doc: ReturnType<typeof persistentDoc>,
	Reminder: PersistentContract["Reminder"],
	durable: Harness,
	api: HookApi,
	ctx: Context,
	messages: readonly Message[],
	supported: boolean,
	requested: boolean,
	canEndQuietly: boolean,
) {
	const now = api.now();
	const last = messages.findLast(
		(m) =>
			m.role === "system" &&
			typeof m.content === "string" &&
			m.content.startsWith("<persistent_mode>"),
	);
	const wasActive = !!last && last.content !== RETIRE;
	const pieces: string[] = [];
	const addition = await durable.commit(async (tx) => {
		const state = await tx.doc(Doc);
		if (!supported || (!state.enabled && !requested)) {
			if (!wasActive) return;
			pieces.push(RETIRE);
		} else {
			const first = (await tx.doc(LiveDoc, api.conversationId)).run?.first;
			if (
				state.started === undefined ||
				now - state.started >= RENEW_AFTER_MS ||
				(first && first !== state.first)
			) {
				state.started = now;
				if (first) state.first = first;
			}
			if (!wasActive) {
				pieces.push(
					INSTRUCTIONS,
					"After an async subagent call, finish the script and continue independent work. Don’t end your turn just to receive a report. Reports can interrupt sleep. Queued messages, card, widget and document replies, and bot chats or DMs arrive only after your turn. If only those remain, finish this turn instead of sleeping. Before a blocking request or a step likely to need approval, finish independent work that needs neither.",
				);
				if (canEndQuietly)
					pieces.push(
						"If a routine or notification asks for silence, suppress only its result. Continue unfinished work. Use stay_quiet only when no work or reply remains this turn.",
					);
			}
			const deadline = persistentDeadline(state.started);
			const clock = "Current UTC time: " + utcMinute(now) + ".";
			const latest = (prefix: string) => {
				const found = messages.findLast(
					(m) =>
						m.role === "system" &&
						typeof m.content === "string" &&
						m.content.includes(prefix),
				);
				return typeof found?.content === "string" ? found.content : "";
			};
			if (
				!wasActive ||
				!latest("Persistent working deadline:").includes(deadline)
			)
				pieces.push(deadline);
			if (!latest("Current UTC time:").includes(clock)) pieces.push(clock);
		}
		if (!pieces.length) return;
		const message = {
			role: "system" as const,
			content: pieces.join("\n\n"),
			timestamp: now,
		};
		await tx.appendEntry(Reminder, api.conversationId, {
			data: { time: now },
			model: [message],
		});
		return message;
	}, ctx);
	if (addition) return { messages: [...messages, addition] };
}
