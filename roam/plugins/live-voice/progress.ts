import {
	AssistantEntry,
	type Context,
	type NativeWatchable,
} from "@earendil-works/pi-roam/v1";
import {
	conversationId,
	type ConversationKey,
	INPUT_ENTRY,
	inputAuthor,
	saidParts,
} from "@earendil-works/pi-roam/v1/harness";
import type {
	Conversation,
	EntryRecord,
} from "@earendil-works/pi-roam/v1/worker";
import type {
	OpenHarness,
	SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { reply, type SpokenTasks } from "./conversation.ts";
import type { VoiceSession } from "./provider.ts";
import { completedVoiceReasoningSummary } from "./shared/reasoning-summary.ts";
import { renderPiSteer } from "./shared/openai/prompts.ts";

const MAX_AGENT_UPDATE_BYTES = 8 * 1024;

function bounded(text: string) {
	const bytes = Buffer.from(text.trim());
	if (bytes.length <= MAX_AGENT_UPDATE_BYTES) return bytes.toString();
	// Streaming drops a character the limit cuts in half.
	return new TextDecoder().decode(bytes.subarray(0, MAX_AGENT_UPDATE_BYTES), {
		stream: true,
	});
}

/** Text an agent wrote before using a tool. Its run isn't over. */
function progressText(entry: EntryRecord) {
	const message = entry.model?.[0];
	if (
		!AssistantEntry.is(entry) ||
		message?.role !== "assistant" ||
		message.stopReason !== "toolUse"
	)
		return "";
	return message.content
		.flatMap((part) => (part.type === "text" ? [part.text] : []))
		.join("\n")
		.trim();
}

/** A summary the provider wrote of an agent's thinking before a tool call. */
function reasoning(entry: EntryRecord) {
	const message = entry.model?.[0];
	return AssistantEntry.is(entry) &&
		message?.role === "assistant" &&
		message.stopReason === "toolUse"
		? (completedVoiceReasoningSummary(message) ?? "")
		: "";
}

const REPORT = {
	answered:
		"Briefly tell the user what this subagent found or completed, not just that it finished.",
	failed: "Briefly tell the user this subagent failed, with useful details.",
	stopped: "Someone stopped this subagent. Background only.",
};

type Follower = {
	target: Conversation;
	open: OpenHarness;
	settings: NativeWatchable<SessionSettings | undefined | null>;
	ctx: Context;
	active: () => VoiceSession | undefined;
	tasks: SpokenTasks;
	forwardReasoningSummaries: boolean;
	/** Pi compacted or started a fresh context. */
	contextReplaced: () => void;
};

/** Keeps a call up to date with its conversation and the subagents working for it. */
export async function followVoiceProgress(
	follower: Follower,
): Promise<() => void> {
	const { target, open, settings, ctx, active } = follower;
	const stops = new Set<() => void>();
	// A subagent's answer, until its report repeats it to Pi.
	const answers = new Map<ConversationKey, string>();
	const seen = new Set<ConversationKey>();

	async function follow(
		conversation: Conversation,
		each: (entry: EntryRecord, session: VoiceSession) => void,
		fromStart = false,
	) {
		const watch = await conversation.watch(ctx);
		let latest = fromStart ? undefined : watch.value.entries.at(-1)?.id;
		// Later frames may fold several commits or drop old entries.
		function forward(entries: readonly EntryRecord[]) {
			for (const entry of entries) {
				if (latest !== undefined && entry.id <= latest) continue;
				latest = entry.id;
				// A forked subagent also shows what it inherited.
				if (entry.conversationId !== conversation.id) continue;
				const session = active();
				if (session) each(entry, session);
			}
		}
		if (fromStart) forward(watch.value.entries);
		watch.start(async (frame) => {
			if (frame.kind === "value") forward(frame.value.entries);
		});
		stops.add(() => void watch.stop());
	}

	async function followSubagents(fromStart: boolean) {
		const current = settings.value;
		if (!current?.known) return;
		for (const [key, { name, archived }] of current.conversations) {
			if (name === undefined || archived || seen.has(key)) continue;
			seen.add(key);
			const id = conversationId(key);
			const record = await open.durable.commit(
				(tx) => tx.conversation(id),
				ctx,
			);
			if (record?.owner?.conversationId !== target.id) continue;
			const conversation = await open.durable.conversation(id, ctx);
			if (!conversation) continue;
			await follow(
				conversation,
				(entry, session) => {
					const answer = bounded(reply(entry));
					if (answer) answers.set(key, answer);
					const text =
						answer ||
						bounded(
							progressText(entry) ||
								(follower.forwardReasoningSummaries ? reasoning(entry) : ""),
						);
					if (text)
						session.background?.(
							"Subagent " +
								name +
								(answer ? " answered" : " progress") +
								", background only:\n" +
								text,
						);
				},
				fromStart,
			);
		}
	}

	await follow(target, (entry, session) =>
		forwardUpdate(entry, session, follower, answers),
	);
	const watch = await settings.watch(ctx);
	stops.add(() => void watch.stop());
	await followSubagents(false);
	watch.start(() => followSubagents(true));
	return () => {
		for (const stop of stops) stop();
	};
}

function forwardUpdate(
	entry: EntryRecord,
	session: VoiceSession,
	{ tasks, forwardReasoningSummaries, contextReplaced }: Follower,
	answers: Map<ConversationKey, string>,
) {
	if (entry.head !== undefined) contextReplaced();
	const message = entry.model?.[0];
	if (AssistantEntry.is(entry)) {
		// Spoken requests get their answer from task delivery.
		const answer = reply(entry);
		if (answer) {
			if (!tasks.pending && !tasks.answered.has(entry.id))
				session.outcome?.(answer);
			return;
		}
		if (message?.role !== "assistant" || message.stopReason !== "toolUse")
			return;
		session.progress?.(
			progressText(entry),
			forwardReasoningSummaries ? reasoning(entry) : "",
		);
		return;
	}
	const author = inputAuthor(entry);
	if (
		entry.kind !== INPUT_ENTRY ||
		!author ||
		message?.role !== "user" ||
		!Array.isArray(message.content)
	)
		return;
	const text = saidParts(message.content, entry)
		.map((part) => (part.type === "text" ? part.text : ""))
		.join("")
		.trim();
	switch (author.kind) {
		case "person": {
			const update = renderPiSteer(text);
			if (update) session.background?.(update);
			return;
		}
		case "subagent": {
			const report = bounded(text);
			const known = answers.get(author.conversation) === report;
			answers.delete(author.conversation);
			const update =
				REPORT[author.outcome] +
				"\n\nSubagent: " +
				author.name +
				(known ? "\nIts answer is already in your context." : "\n\n" + report);
			if (author.outcome === "stopped") session.background?.(update);
			else session.announce?.(update);
			return;
		}
		case "agent":
		case "conversation":
			session.announce?.(
				"Briefly relay this agent’s update to the user. Your own agent has it too.\n\nAgent: " +
					author.name +
					"\n\n" +
					bounded(text),
			);
	}
}
