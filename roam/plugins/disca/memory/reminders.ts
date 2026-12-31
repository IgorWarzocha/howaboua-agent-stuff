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
import { ThreadMind } from "./home.ts";
import { latestInput, savedForInput } from "./notes.ts";
import { hasCommsTool, hasTool } from "../tool-names.ts";
import { STAGES } from "./stages.ts";

const ReminderEntry = discaPlugin.entry<{ stage: number }>("reminder");
const Reminded = defineDoc<{
	window?: EntryId | null;
	stage: number;
	/** The input the last urgent reminder was about. */
	input?: EntryId | null;
	/** This window reached the limit. */
	full?: boolean;
}>({
	kind: "howaboua.disca.reminded",
	version: 1,
	scope: "conversation",
	checkpointWhen: () => true,
	history: "rewindable",
	fork: "initial",
	initial: () => ({ stage: 0 }),
});

/** How far along a window is: 0 to 3. Small models reach each stage by share, not by size. */
const stageOf = (used: number, size: number, most: number) =>
	STAGES.filter(
		({ limit, model }) => used >= Math.min(most * limit, size * model),
	).length;

/** Whether the current window reached its limit, so it has to end after this turn. */
export async function windowFull(tx: Tx, id: ConversationId) {
	const { full, window } = await tx.doc(Reminded, id);
	return !!full && window === ((await tx.latestHeadMarker(id))?.id ?? null);
}

const tell = (tx: Tx, id: ConversationId, stage: number, now: number) =>
	tx.appendEntry(ReminderEntry, id, {
		data: { stage },
		model: [
			{ role: "system", content: STAGES[stage - 1]!.text, timestamp: now },
		],
	});

export function reminders(
	conversation: (
		id: ConversationId,
		context: Context,
	) => Promise<Conversation | undefined>,
	/** The most tokens a conversation may hold. */
	limit: (id: ConversationId) => number,
) {
	async function remind(answer: EntryId, api: HookApi, context: Context) {
		const message = (await api.entry(answer, context))?.model?.[0];
		if (message?.role !== "assistant") return;
		const agent = await api.agent(context);
		const tools = [...agent.callable, ...agent.tools];
		if (
			(!hasTool(tools, "remember") && !hasCommsTool(tools, "notes")) ||
			!agent.model
		)
			return;
		const size = api.models.getModel(
			agent.model.provider,
			agent.model.modelId,
		)?.contextWindow;
		if (!size) return;
		const { input, cacheRead, cacheWrite, output } = message.usage;
		const id = api.conversationId;
		const stage = stageOf(
			input + cacheRead + cacheWrite + output,
			size,
			limit(id),
		);
		if (!stage) return;
		const commsRollover = hasCommsTool(tools, "new_context");
		await (
			await conversation(id, context)
		)?.commit(async (tx) => {
			const reminded = await tx.doc(Reminded, id);
			const window = (await tx.latestHeadMarker(id))?.id ?? null;
			if (reminded.window !== window) {
				reminded.window = window;
				reminded.stage = 0;
				delete reminded.full;
			}
			if (stage === 3) reminded.full = true;
			// On the main conversation, let Comms own rollover reminders when its new_context tool is active.
			const inThread = !!(await tx.doc(ThreadMind, id)).main;
			if (commsRollover && !inThread) return;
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
