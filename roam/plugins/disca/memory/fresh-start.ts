import { bool, str, type Context, obj, opt } from "@earendil-works/pi-roam/v1";
import { inputDraft } from "@earendil-works/pi-roam/v1/harness";
import {
	type Conversation,
	type ConversationId,
	defineDoc,
	type EntryId,
	GenerationTask,
	hook,
	InboxDoc,
	LiveDoc,
	ResetEntry,
} from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	type HarnessTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { discaPlugin } from "../plugin.ts";
import { runStart } from "../turns/origin.ts";
import { savedForInput } from "./notes.ts";

const Asked = defineDoc<{ run?: EntryId; resume?: boolean }>({
	kind: "howaboua.disca.fresh-start",
	version: 1,
	scope: "conversation",
	checkpointWhen: () => true,
	history: "rewindable",
	fork: "initial",
	initial: () => ({}),
});

export const brainKickflip: HarnessTool = defineTool({
	name: "brain_kickflip",
	direct: true,
	scope: "main",
	description:
		"Start fresh once this reply is done. Save a checkpoint with remember first. resume:true only when work is still unfinished→you carry on with it in the new window",
	parameters: obj({ resume: opt(bool()) }),
	structuredOutputSchema: str(),
	execute: async ({ resume }, api, context) => {
		await api.commit(async (tx) => {
			const id = api.conversationId;
			if (!(await savedForInput(tx, id)))
				throw new Error(
					"Save a checkpoint with remember first, then call brain_kickflip again",
				);
			const run = await runStart(tx, id, api.taskId);
			if (!run) throw new Error("Nothing is running to finish first");
			const asked = await tx.doc(Asked, id);
			asked.run = run;
			asked.resume = resume ?? false;
		}, context);
		const text =
			"Scheduled. Finish your reply. The fresh window opens right after it.";
		return { output: [{ type: "text", text }], structuredOutput: text };
	},
});

/** Cuts after the answer. A failed or stopped run keeps its window. */
export function freshStart(
	conversation: (
		id: ConversationId,
		context: Context,
	) => Promise<Conversation | undefined>,
) {
	return hook(GenerationTask, {
		async onRunEnd(end, api, context) {
			if (!end.first) return;
			const id = api.conversationId;
			const current = await conversation(id, context);
			if (!current) return;
			await current.commit(async (tx) => {
				const asked = await tx.doc(Asked, id);
				if (asked.run !== end.first) return;
				const again = asked.resume ?? false;
				delete asked.run;
				delete asked.resume;
				if (end.kind !== "answered" || end.reason !== "answer" || end.cut)
					return;
				const live = await tx.doc(LiveDoc, id);
				// Whoever wrote meanwhile is answered with everything still in view.
				if (
					live.run ||
					live.compactions?.length ||
					(await tx.doc(InboxDoc, id)).items.length ||
					(await tx.latestEntryId(id)) !== end.answer
				)
					return;
				// Admission must precede table writes. The reset hides its input, so carry the instruction across.
				const resume =
					"Read your checkpoint, then carry on with the unfinished work.";
				if (again)
					await current.admit(tx, {
						...inputDraft(
							{ kind: "plugin", plugin: discaPlugin.name, name: "Disca" },
							resume,
							[],
						),
						whenBusy: "steer",
						requestId: "disca:resume:" + end.first,
					});
				await tx.appendEntry(ResetEntry, id, {
					head: "self",
					model: [
						{
							role: "user",
							content:
								"This is a fresh context window. Read your checkpoint with remember before you answer anyone. Use recall for what your notes leave out." +
								(again ? " " + resume : ""),
							timestamp: api.now(),
						},
					],
				});
			}, context);
		},
	});
}
