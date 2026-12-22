import type { Context } from "@earendil-works/pi-roam/v1";
import {
	CompactionTask,
	defineTask,
	GenerationTask,
	hook,
	InboxDoc,
	LiveDoc,
	ResetEntry,
	type Conversation,
	type ConversationId,
	type EntryId,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import type { RolloverTailMode } from "../contract.ts";
import {
	checkpointRound,
	ensureWindow,
	freshForRequest,
	handoffText,
	NotesState,
	WindowState,
} from "./notes-engine.ts";

type Policy = {
	normalCompaction: boolean;
	enabled: boolean;
	noteSaveMarkers: boolean;
	taskCompletionRollover: boolean;
	idleMinutes: number;
	tail: RolloverTailMode;
};
type Deadline = { answer: EntryId; minutes: number; until: number };

/** Check and cut in one Durable transaction. Never enqueue a reset behind newer input. */
async function resetAfter(
	tx: Tx,
	id: ConversationId,
	answer: EntryId,
	tail: RolloverTailMode,
	now: number,
	reason: "idle" | "completion",
) {
	if ((await tx.latestEntryId(id)) !== answer) return;
	const live = await tx.doc(LiveDoc, id);
	if (
		live.run ||
		live.compactions?.length ||
		(await tx.doc(InboxDoc, id)).items.length
	)
		return;
	const window = await ensureWindow(tx, id, now);
	const catalog = await tx.doc(NotesState, id);
	// The explicit request already proved round freshness before the final answer.
	if (
		reason === "completion"
			? !(await checkpointRound(tx, id, window, catalog))
			: !(await freshForRequest(tx, id, window, catalog))
	)
		return;
	const content = await handoffText(tx, id, window, catalog, tail, "wait");
	await tx.appendEntry(ResetEntry, id, {
		head: "self",
		model: [{ role: "user", content, timestamp: now }],
	});
}

export function automaticRollover(
	policy: () => Policy,
	conversation: (
		id: ConversationId,
		ctx: Context,
	) => Promise<Conversation | undefined>,
	refreshMarkers: () => void,
) {
	const idle = defineTask<Deadline, { phase: "wait" | "check" }, null>({
		name: "howaboua.comms.idle-rollover",
		version: 1,
		initial: () => ({ phase: "wait" }),
		phases: {
			wait: async (task, runtime, ctx) =>
				runtime.sleepUntil(task.input.until, { phase: "check" }, ctx),
			check: async (task, runtime, ctx) => {
				await runtime.commit(async (tx) => {
					const current = policy();
					if (current.enabled && current.idleMinutes === task.input.minutes)
						await resetAfter(
							tx,
							runtime.conversationId,
							task.input.answer,
							current.tail,
							runtime.now(),
							"idle",
						);
					return {
						status: "terminal",
						outcome: { status: "completed", result: null },
					} as const;
				}, ctx);
				if (policy().noteSaveMarkers) refreshMarkers();
			},
		},
		abort: async (_task, runtime, ctx) => {
			await runtime.commit(
				() =>
					({
						status: "terminal",
						outcome: { status: "aborted", reason: "cancelled" },
					}) as const,
				ctx,
			);
		},
	});
	const after = hook(GenerationTask, {
		async onRunEnd(end, api, ctx) {
			if (!end.first) return;
			const id = api.conversationId;
			const conv = await conversation(id, ctx);
			if (!conv) return;
			await conv.commit(async (tx) => {
				const state = await tx.doc(WindowState, id);
				delete state.savedAnswer;
				if (
					policy().noteSaveMarkers &&
					end.kind === "answered" &&
					end.reason === "answer" &&
					!end.cut &&
					state.window &&
					(await tx.latestEntryId(id)) === end.answer
				) {
					const round = await checkpointRound(
						tx,
						id,
						state.window,
						await tx.doc(NotesState, id),
					);
					if (round && round >= end.first) state.savedAnswer = end.answer;
				}
				const pending = state.completion;
				if (!pending || pending.first !== end.first) return;
				delete state.completion;
				const settings = policy();
				if (
					!settings.enabled ||
					!settings.taskCompletionRollover ||
					end.kind !== "answered" ||
					end.cut ||
					end.reason !== "answer"
				)
					return;
				const task = await tx.task(pending.task);
				if (
					task?.state.status !== "terminal" ||
					task.state.outcome.status !== "completed"
				)
					return;
				await resetAfter(
					tx,
					id,
					end.answer,
					settings.tail,
					api.now(),
					"completion",
				);
			}, ctx);
			if (policy().noteSaveMarkers) refreshMarkers();
		},
		async afterRun(run, api, ctx) {
			const current = policy();
			if (!current.enabled || !current.idleMinutes || run.reason !== "answer")
				return;
			const conv = await conversation(api.conversationId, ctx);
			if (!conv) return;
			await conv.commit(async (tx) => {
				const settings = policy();
				if (!settings.enabled || !settings.idleMinutes) return;
				const catalog = await tx.doc(NotesState, api.conversationId);
				if (
					!catalog.lastWrite ||
					(await tx.latestEntryId(api.conversationId)) !== run.answer
				)
					return;
				const state = await tx.doc(WindowState, api.conversationId);
				if (
					state.idleAnswer === run.answer ||
					!state.window ||
					!(await freshForRequest(
						tx,
						api.conversationId,
						state.window,
						catalog,
					))
				)
					return;
				// An afterRun hook can replay if the generation restarts before its final commit.
				state.idleAnswer = run.answer;
				const minutes = settings.idleMinutes;
				await tx.createTask(
					idle,
					{ answer: run.answer, minutes, until: api.now() + minutes * 60000 },
					{ ownership: { kind: "conversation" }, background: true },
				);
			}, ctx);
		},
	});
	const compact = hook(CompactionTask, {
		async beforeCompact({ reason, instructions }, api, ctx) {
			const current = policy();
			if (!current.enabled || current.normalCompaction || reason === "overflow")
				return;
			if (reason === "threshold") return { kind: "decline" };
			const id = api.conversationId;
			const conv = await conversation(id, ctx);
			if (!conv) return { kind: "decline" };
			const summary = await conv.commit(async (tx) => {
				const window = await ensureWindow(tx, id, api.now());
				const catalog = await tx.doc(NotesState, id);
				if (!(await freshForRequest(tx, id, window, catalog))) return;
				// Durable already retains the suffix verbatim. Don't duplicate it in the handoff.
				return handoffText(
					tx,
					id,
					window,
					catalog,
					"off",
					"compact",
					instructions,
				);
			}, ctx);
			return summary ? { kind: "summary", summary } : { kind: "decline" };
		},
	});
	return { idle, after, compact };
}
