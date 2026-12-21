import type { Context } from "@earendil-works/pi-roam/v1";
import {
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
import type { RolloverTailMode } from "./contract.ts";
import {
	ensureWindow,
	freshForRequest,
	handoffText,
	NotesState,
	WindowState,
} from "./notes-engine.ts";

type Policy = {
	enabled: boolean;
	afterAnswer: boolean;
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
	idle: boolean,
) {
	if ((await tx.latestEntryId(id)) !== answer) return;
	const live = await tx.doc(LiveDoc, id);
	if (
		(idle && live.run) ||
		live.compactions?.length ||
		(await tx.doc(InboxDoc, id)).items.length
	)
		return;
	const window = await ensureWindow(tx, id, now);
	const catalog = await tx.doc(NotesState, id);
	if (!(await freshForRequest(tx, id, window, catalog))) return;
	const content = await handoffText(tx, id, window, catalog, tail);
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
							true,
						);
					return {
						status: "terminal",
						outcome: { status: "completed", result: null },
					} as const;
				}, ctx);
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
		async afterRun(run, api, ctx) {
			const current = policy();
			if (
				!current.enabled ||
				(!current.afterAnswer && !current.idleMinutes) ||
				run.reason !== "answer"
			)
				return;
			const conv = await conversation(api.conversationId, ctx);
			if (!conv) return;
			await conv.commit(async (tx) => {
				const settings = policy();
				if (
					!settings.enabled ||
					(!settings.afterAnswer && !settings.idleMinutes)
				)
					return;
				if (settings.afterAnswer) {
					await resetAfter(
						tx,
						api.conversationId,
						run.answer,
						settings.tail,
						api.now(),
						false,
					);
					return;
				}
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
	return { idle, after };
}
