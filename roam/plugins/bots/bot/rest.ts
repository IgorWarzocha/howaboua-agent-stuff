// Time for itself: after a quiet while, or once its window is full, a bot writes itself a note and starts fresh with it.
import type { Context } from "@earendil-works/pi-roam/v1";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import {
	type Conversation,
	ConversationBusy,
	defineTask,
	type EntryId,
	GenerationTask,
	hook,
	InboxDoc,
	LiveDoc,
	ResetEntry,
} from "@earendil-works/pi-roam/v1/worker";
import { startsTurn, textOf } from "../chat/spoken.ts";
import { type Rest, RestTime, WakeUp } from "../contract.ts";
import { botsPlugin } from "../plugin.ts";
import { AWAY, rest, rested } from "../tool-copy.ts";
import { turnDraft } from "./turn.ts";

/** Before a provider that keeps the window cached for two hours lets go of it. */
const QUIET_MS = 105 * 60_000;
/** Roam was off meanwhile. The cache is gone, so reading everything again for this isn't worth it. */
const LATE_MS = 10 * 60_000;
/** A wake that found nothing leaves this little behind that a fresh start isn't worth a turn. */
const LITTLE = 32_000;
const LOOK_BACK = 100;

type Plan = {
	/** The last entry before it got quiet. */
	answer: EntryId;
	reason: "quiet" | "full";
	at: number;
};

export function resting(
	conversation: (
		id: number,
		context: Context,
	) => Promise<Conversation | undefined>,
	/** Nothing when this chat is no bot. */
	settings: () => Rest | undefined,
	/** The note of a turn that ended without an answer. */
	quietNote: () => string | undefined,
	/** Whether people use the project right now. */
	around: (context: Context) => Promise<boolean>,
	/** True when another resident (e.g. Disca naps) owns quiet rest and rollover. */
	delegated: () => boolean = () => false,
) {
	async function begin(
		{ answer, reason, at }: Plan,
		id: number,
		now: number,
		context: Context,
	) {
		if (delegated()) return;
		const own = await conversation(id, context);
		const set = settings();
		if (!own || !set) return;
		if (reason === "quiet") {
			const last = await own.commit((tx) => tx.latestEntryId(own.id), context);
			if (last !== answer || now > at + LATE_MS) return;
		}
		// Only the note then. Everything else would get in their way.
		const alone = reason === "quiet" && set.away && !(await around(context));
		const away = alone ? set.prompt.trim() || AWAY : "";
		try {
			await own.commit(async (tx) => {
				// A full-window rest belongs after this answer, never in a newer run.
				if (reason === "full") {
					const { run } = await tx.doc(LiveDoc, own.id);
					if (
						(run && run.afterRun?.summary?.last !== answer) ||
						(await tx.latestEntryId(own.id)) !== answer ||
						(await tx.doc(InboxDoc, own.id)).items.length
					)
						return;
				}
				await own.admit(tx, {
					...turnDraft({
						from: "Bots",
						text: rest(reason, away),
						entry: { kind: RestTime.kind, data: { reason } },
						request: `${botsPlugin.id("rest")}:${answer}`,
					}),
					whenBusy:
						reason === "quiet" ? ("reject" as const) : ("steer" as const),
				});
			}, context);
		} catch (error) {
			// Somebody wrote first.
			if (!(error instanceof ConversationBusy)) throw error;
		}
	}

	const task = defineTask<Plan, { phase: "wait" | "rest" }, null>({
		name: botsPlugin.id("rest"),
		version: 1,
		initial: () => ({ phase: "wait" }),
		phases: {
			wait: (record, runtime, context) =>
				runtime.sleepUntil(record.input.at, { phase: "rest" }, context),
			rest: async (record, runtime, context) => {
				await begin(
					record.input,
					runtime.conversationId,
					runtime.now(),
					context,
				);
				await runtime.commit(
					() =>
						({
							status: "terminal",
							outcome: { status: "completed", result: null },
						}) as const,
					context,
				);
			},
		},
		abort: async (_record, runtime, context) => {
			await runtime.commit(
				() =>
					({
						status: "terminal",
						outcome: { status: "aborted", reason: "cancelled" },
					}) as const,
				context,
			);
		},
	});

	const hooks = hook(GenerationTask, {
		async afterRun(run, api, context) {
			const set = settings();
			if (!set || delegated()) return;
			const own = await conversation(api.conversationId, context);
			const message = (await api.entry(run.answer, context))?.model?.[0];
			if (!own || message?.role !== "assistant") return;
			const { input, cacheRead, cacheWrite, output } = message.usage;
			const size = input + cacheRead + cacheWrite + output;
			const full = size >= set.freshAt;
			await own.commit(async (tx) => {
				const live = await tx.doc(LiveDoc, own.id);
				const { items } = await tx.scanEntries(
					{
						conversationId: own.id,
						order: "ascending",
						...(live.run?.first ? { minEntryId: live.run.first } : {}),
					},
					LOOK_BACK,
				);
				// Its own rest doesn't lead to the next one.
				if (items.some((entry) => entry.kind === RestTime.kind)) return;
				if (
					run.reason === "terminate" &&
					size < Math.min(LITTLE, set.freshAt) &&
					items.some((entry) => entry.kind === WakeUp.kind)
				)
					return;
				const reason: Plan["reason"] = full ? "full" : "quiet";
				await tx.createTask(
					task,
					{
						answer: run.last,
						reason,
						at: api.now() + (full ? 0 : QUIET_MS),
					},
					{ ownership: { kind: "conversation" }, background: true },
				);
			}, context);
		},
		async onRunEnd(end, api, context) {
			if (!end.first || end.kind !== "answered") return;
			const { first, answer, last, reason } = end;
			const kept = reason === "terminate" && quietNote();
			const own = await conversation(api.conversationId, context);
			await own?.commit(async (tx) => {
				const { items } = await tx.scanEntries(
					{
						conversationId: own.id,
						minEntryId: first,
						maxEntryId: last,
						order: "ascending",
					},
					LOOK_BACK,
				);
				const inputs = items.filter(
					(entry) => inputAuthor(entry) || startsTurn(entry),
				);
				if (inputs.length !== 1 || inputs[0]!.kind !== RestTime.kind) return;
				const live = await tx.doc(LiveDoc, own.id);
				// Whoever wrote meanwhile is answered with everything still in view.
				if (
					live.run ||
					live.compactions?.length ||
					(await tx.doc(InboxDoc, own.id)).items.length ||
					(await tx.latestEntryId(own.id)) !== last
				)
					return;
				const said = items.find(({ id }) => id === answer)?.model?.[0];
				const note = kept || textOf(said?.content);
				if (!note) return;
				await tx.appendEntry(ResetEntry, own.id, {
					head: "self",
					model: [
						{ role: "user", content: rested(note), timestamp: api.now() },
					],
				});
			}, context);
		},
	});
	return { task, hooks };
}
