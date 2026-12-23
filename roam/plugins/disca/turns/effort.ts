import { type Context, obj, oneOf, str } from "@earendil-works/pi-roam/v1";
import {
	AgentDoc,
	type Api,
	type Conversation,
	type ConversationId,
	configure,
	clampThinkingLevel,
	defineDoc,
	type EntryId,
	GenerationTask,
	hook,
	type Model,
	type ModelThinkingLevel,
} from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	type HarnessTool,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { runStart } from "./origin.ts";

const Effort = defineDoc<{
	active?: {
		run: EntryId;
		before: ModelThinkingLevel;
		applied: ModelThinkingLevel;
	};
}>({
	kind: "howaboua.disca.effort",
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	checkpointWhen: () => true,
	initial: () => ({}),
});

/**
 * Models that take a new level in the middle of a conversation. On others it would throw the prompt cache away.
 * OpenAI's own API marks its models for it, but refuses it from a ChatGPT sign-in.
 */
const supported = (model: Model<Api>, chatGptSignIn: boolean) =>
	!(chatGptSignIn && model.api === "openai-responses") &&
	(model.compat as { supportsMidConvoEffort?: boolean } | undefined)
		?.supportsMidConvoEffort === true;

export const thinkItOver = (
	isChatGptSignIn: (provider: string) => boolean,
): HarnessTool =>
	defineTool({
		name: "think_it_over",
		direct: true,
		scope: "main",
		description:
			"Change reasoning from the next step until this turn ends. Stay low for chat and simple lookups. Use medium for multi-step research, high for serious harness work or substantive writing",
		parameters: obj({ effort: oneOf("low", "medium", "high") }),
		structuredOutputSchema: str(),
		async execute({ effort }, api, context) {
			const { model: ref } = await api.agent(context);
			const model = ref && api.models.getModel(ref.provider, ref.modelId);
			if (!model || !supported(model, isChatGptSignIn(model.provider)))
				throw new Error(
					"This model keeps one reasoning level per conversation. Carry on with the current one.",
				);
			const level = clampThinkingLevel(model, effort);
			await api.commit(async (tx) => {
				const id = api.conversationId;
				const run = await runStart(tx, id, api.taskId);
				if (run === undefined) throw new Error("No active turn to change");
				const agent = await tx.doc(AgentDoc, id);
				const state = await tx.doc(Effort, id);
				const now = agent.thinkingLevel ?? "off";
				const before = state.active?.run === run ? state.active.before : now;
				if (level !== now) await configure(tx, id, { thinkingLevel: level });
				if (level === before) delete state.active;
				else state.active = { run, before, applied: level };
			}, context);
			const text = `Reasoning: ${level} for this turn`;
			return { output: [{ type: "text", text }], structuredOutput: text };
		},
	});

/** Puts the chosen level back when the turn ends, also after a failure or a restart. A level a person picked meanwhile stays. */
export const restoreEffort = (
	conversation: (
		id: ConversationId,
		context: Context,
	) => Promise<Conversation | undefined>,
) =>
	hook(GenerationTask, {
		async onRunEnd(_end, api, context) {
			const id = api.conversationId;
			await (
				await conversation(id, context)
			)?.commit(async (tx) => {
				const state = await tx.doc(Effort, id);
				const { active } = state;
				if (!active) return;
				delete state.active;
				if (
					((await tx.doc(AgentDoc, id)).thinkingLevel ?? "off") ===
					active.applied
				)
					await configure(tx, id, { thinkingLevel: active.before });
			}, context);
		},
	});
