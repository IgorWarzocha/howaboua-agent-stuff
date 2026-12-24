// Time for itself: after a quiet while, or once its window is full, a bot writes itself a note and starts fresh with it.
import type { Context } from "@earendil-works/pi-roam/v1";
import { inputAuthor, inputDraft } from "@earendil-works/pi-roam/v1/harness";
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
import { textOf } from "../chat/spoken.ts";
import { type Rest, RestTime } from "../contract.ts";
import { botsPlugin } from "../plugin.ts";
import { AWAY, rest, rested } from "../tool-copy.ts";

/** Before a provider that keeps the window cached for two hours lets go of it. */
const QUIET_MS = 105 * 60_000;
/** Roam was off meanwhile. The cache is gone, so reading everything again for this isn't worth it. */
const LATE_MS = 10 * 60_000;
const LOOK_BACK = 100;

type Plan = { answer: EntryId; reason: "quiet" | "full"; at: number };

export function resting(
	conversation: (
		id: number,
		context: Context,
	) => Promise<Conversation | undefined>,
	/** Nothing when this chat is no bot. */
	settings: () => Rest | undefined,
) {
	async function begin(
		{ answer, reason, at }: Plan,
		id: number,
		now: number,
		context: Context,
	) {
		const own = await conversation(id, context);
		const set = settings();
		if (!own || !set) return;
		if (reason === "quiet") {
			const last = await own.commit((tx) => tx.latestEntryId(own.id), context);
			if (last !== answer || now > at + LATE_MS) return;
		}
		const away =
			reason === "quiet" && set.away ? set.prompt.trim() || AWAY : "";
		try {
			await own.submit(
				{
					...inputDraft(
						{ kind: "plugin", plugin: botsPlugin.name, name: "Bots" },
						rest(reason, away),
						[],
						{ kind: RestTime.kind, data: { reason } },
					),
					whenBusy:
						reason === "quiet" ? ("reject" as const) : ("followUp" as const),
					requestId: `${botsPlugin.id("rest")}:${answer}`,
				},
				context,
			);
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
			if (!set || run.reason !== "answer") return;
			const own = await conversation(api.conversationId, context);
			const message = (await api.entry(run.answer, context))?.model?.[0];
			if (!own || message?.role !== "assistant") return;
			const { input, cacheRead, cacheWrite, output } = message.usage;
			const full = input + cacheRead + cacheWrite + output >= set.freshAt;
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
				const reason: Plan["reason"] = full ? "full" : "quiet";
				await tx.createTask(
					task,
					{
						answer: run.answer,
						reason,
						at: api.now() + (full ? 0 : QUIET_MS),
					},
					{ ownership: { kind: "conversation" }, background: true },
				);
			}, context);
		},
		async onRunEnd(end, api, context) {
			if (!end.first || end.kind !== "answered" || end.reason !== "answer")
				return;
			const { first, answer } = end;
			const own = await conversation(api.conversationId, context);
			await own?.commit(async (tx) => {
				const { items } = await tx.scanEntries(
					{
						conversationId: own.id,
						minEntryId: first,
						maxEntryId: answer,
						order: "ascending",
					},
					LOOK_BACK,
				);
				const inputs = items.filter((entry) => inputAuthor(entry));
				if (inputs.length !== 1 || inputs[0]!.kind !== RestTime.kind) return;
				const live = await tx.doc(LiveDoc, own.id);
				// Whoever wrote meanwhile is answered with everything still in view.
				if (
					live.run ||
					live.compactions?.length ||
					(await tx.doc(InboxDoc, own.id)).items.length ||
					(await tx.latestEntryId(own.id)) !== answer
				)
					return;
				const said = items.find(({ id }) => id === answer)?.model?.[0];
				const note = textOf(said?.content);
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
