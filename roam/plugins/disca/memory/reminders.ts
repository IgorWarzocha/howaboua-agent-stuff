import type { Context } from "@earendil-works/pi-roam/v1";
import {
	type Conversation,
	type ConversationId,
	defineDoc,
	type EntryId,
	GenerationTask,
	hook,
	type HookApi,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import { discaPlugin } from "../plugin.ts";
import { latestInput, savedForInput } from "./notes.ts";
import { hasTool } from "../tool-names.ts";

const ReminderEntry = discaPlugin.entry<{ stage: number }>("reminder");
const Reminded = defineDoc<{
	window?: EntryId | null;
	stage: number;
	/** The input the last urgent reminder was about. */
	input?: EntryId | null;
}>({
	kind: "howaboua.disca.reminded",
	version: 1,
	scope: "conversation",
	checkpointWhen: () => true,
	history: "rewindable",
	fork: "initial",
	initial: () => ({ stage: 0 }),
});

const stages = [
	{
		tokens: 64_000,
		share: 0.5,
		text: "Save a short checkpoint with remember so you can pick up where you left off. Keep going in this window.",
	},
	{
		tokens: 96_000,
		share: 0.7,
		text: "At the next natural break, update your checkpoint with remember, call brain_kickflip and finish your reply. The next exchange starts fresh.",
	},
	{
		tokens: 128_000,
		share: 0.85,
		text: "Your window is filling up. Save a checkpoint with remember now, before anything else. Then call brain_kickflip and finish your reply.",
	},
];

/** How far along a window is: 0 to 3. Small models reach each stage by share, not by size. */
const stageOf = (used: number, size: number) =>
	stages.filter(({ tokens, share }) => used >= Math.min(tokens, size * share))
		.length;

const tell = (tx: Tx, id: ConversationId, stage: number, now: number) =>
	tx.appendEntry(ReminderEntry, id, {
		data: { stage },
		model: [
			{ role: "system", content: stages[stage - 1]!.text, timestamp: now },
		],
	});

export function reminders(
	conversation: (
		id: ConversationId,
		context: Context,
	) => Promise<Conversation | undefined>,
) {
	async function remind(answer: EntryId, api: HookApi, context: Context) {
		const message = (await api.entry(answer, context))?.model?.[0];
		if (message?.role !== "assistant") return;
		const agent = await api.agent(context);
		if (
			!hasTool([...agent.callable, ...agent.tools], "remember") ||
			!agent.model
		)
			return;
		const size = api.models.getModel(
			agent.model.provider,
			agent.model.modelId,
		)?.contextWindow;
		if (!size) return;
		const { input, cacheRead, cacheWrite, output } = message.usage;
		const stage = stageOf(input + cacheRead + cacheWrite + output, size);
		if (!stage) return;
		const id = api.conversationId;
		await (
			await conversation(id, context)
		)?.commit(async (tx) => {
			const reminded = await tx.doc(Reminded, id);
			const window = (await tx.latestHeadMarker(id))?.id ?? null;
			if (reminded.window !== window) {
				reminded.window = window;
				reminded.stage = 0;
			}
			const input = await latestInput(tx, id);
			// Urgent comes back with every new input until something is saved.
			const again =
				stage === 3 && reminded.stage === 3 && reminded.input !== input;
			if (stage <= reminded.stage && !again) return;
			// A saved checkpoint covers the first and last. Starting fresh still needs saying.
			if (stage !== 2 && (await savedForInput(tx, id))) {
				// Never told to start fresh in this window, and a jump went past it.
				if (stage !== 3 || reminded.stage >= 2) return;
				reminded.stage = 2;
				await tell(tx, id, 2, api.now());
				return;
			}
			reminded.stage = stage;
			reminded.input = input;
			await tell(tx, id, stage, api.now());
		}, context);
	}
	return hook(GenerationTask, {
		async afterTools(assistant, results, api, context) {
			if (results.length) await remind(assistant, api, context);
		},
		async afterRun(run, api, context) {
			if (run.reason === "answer") await remind(run.answer, api, context);
		},
	});
}
