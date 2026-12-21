// Native Durable auto-reasoning controller for howaboua.pcc.
// Adjusts `AgentDoc.thinkingLevel` mid-run for models with `compat.supportsMidConvoEffort`
// (pi-ai emits cache-preserving mid-conversation effort updates), never lowers below the
// user's starting level, respects manual selector changes mid-run, and restores the baseline
// in `GenerationTask.onRunEnd` across restarts/reloads via `AutoReasoningDoc`.

import type { Context } from "@earendil-works/pi-roam/v1";
import {
	AgentDoc,
	type ConversationId,
	clampThinkingLevel,
	configure,
	defineDoc,
	type Models,
	type ModelThinkingLevel,
	type ToolExecutionApi,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	isAutoReasoningSupported,
	isModelInScope,
	type ModelScopeMode,
} from "./model-scope.ts";

export const AUTO_REASONING_TARGET_LEVELS = [
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
] as const;

type AutoReasoningTargetLevel = (typeof AUTO_REASONING_TARGET_LEVELS)[number];

export const PLAIN_AUTO_REASONING_GUIDANCE =
	"Raise effort when stuck, assumptions fail, or results contradict predictions. Use low for execution and reconnaissance, medium for planning and investigation, and high for difficult problems that resist multiple approaches. Return to the user's minimum once the path is clear.";

export const COMPACT_AUTO_REASONING_GUIDANCE =
	"Raise effort when stuck, assumptions fail, or results contradict predictions. Execution and reconnaissance→low; planning and investigation→medium; problems resisting multiple approaches→high. Return to the user's minimum once the path is clear.";

const THINKING_LEVEL_ORDER: readonly ModelThinkingLevel[] = [
	"off",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
];

type ActiveAutoReasoning = {
	provider: string;
	api: string;
	modelId: string;
	baseline: ModelThinkingLevel;
	applied: ModelThinkingLevel;
};

type AutoReasoningDocState = {
	active?: ActiveAutoReasoning;
};

/** Latest-only per-conversation record of an active temporary reasoning override (`fork: "initial"`). */
const AutoReasoningDoc = defineDoc<AutoReasoningDocState>({
	kind: "howaboua.pcc.auto-reasoning",
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({}),
	checkpointWhen: () => true,
});

export interface AutoReasoningConfig {
	readonly autoReasoning: boolean;
	readonly modelScope: ModelScopeMode;
	readonly modelOverrides: Readonly<Record<string, boolean>>;
}

export interface AutoReasoningController {
	adjust(
		target: AutoReasoningTargetLevel,
		api: ToolExecutionApi,
		context: Context,
	): Promise<{ level: ModelThinkingLevel; floor: ModelThinkingLevel }>;
	settle(
		conversationId: ConversationId,
		models: Models,
		context: Context,
	): Promise<void>;
}

const UNAVAILABLE_MESSAGE =
	"Reasoning adjustment is unavailable in this session. Continue with the current reasoning level. Other tools remain available";

function sameModelLane(
	active: ActiveAutoReasoning,
	provider: string,
	api: string,
	modelId: string,
): boolean {
	return (
		active.provider === provider &&
		active.api === api &&
		active.modelId === modelId
	);
}

/** Creates the auto-reasoning state controller shared by `change_reasoning` and `onRunEnd`. */
export function createAutoReasoningController(options: {
	getConfig: () => AutoReasoningConfig;
	getHarness: () => OpenHarness | undefined;
	getProviderType: (providerId: string) => string | undefined;
}): AutoReasoningController {
	const activeByConv = new Set<ConversationId>();
	const checkedByConv = new Set<ConversationId>();

	return {
		async adjust(target, api, context) {
			const config = options.getConfig();
			if (!config.autoReasoning) throw new Error(UNAVAILABLE_MESSAGE);

			const agent = await api.agent(context);
			const modelRef = agent.model;
			const model = modelRef
				? api.models.getModel(modelRef.provider, modelRef.modelId)
				: undefined;
			if (!model) throw new Error(UNAVAILABLE_MESSAGE);
			if (
				!isModelInScope(
					{
						provider: model.provider,
						providerType: options.getProviderType(model.provider),
						api: model.api,
						id: model.id,
					},
					config.modelScope,
					config.modelOverrides,
				)
			) {
				throw new Error(UNAVAILABLE_MESSAGE);
			}
			if (!isAutoReasoningSupported(model)) {
				throw new Error(
					`Reasoning adjustment is not supported for ${model.provider}/${model.id}. Continue with the current reasoning level. Other tools remain available`,
				);
			}

			const result = await api.commit(async (tx) => {
				const agentDoc = await tx.doc(AgentDoc, api.conversationId);
				const stateDoc = await tx.doc(AutoReasoningDoc, api.conversationId);
				const previous: ModelThinkingLevel = agentDoc.thinkingLevel ?? "off";
				const existing = stateDoc.active;

				let baseline: ModelThinkingLevel;
				if (
					existing &&
					sameModelLane(existing, model.provider, model.api, model.id)
				) {
					// A manual selector change mid-run supersedes the tool's last applied level.
					baseline =
						previous !== existing.applied ? previous : existing.baseline;
				} else {
					baseline = previous;
				}

				const floorIndex = THINKING_LEVEL_ORDER.indexOf(baseline);
				const requestedIndex = THINKING_LEVEL_ORDER.indexOf(target);
				const flooredTarget: ModelThinkingLevel =
					requestedIndex < floorIndex ? baseline : target;
				let effective: ModelThinkingLevel =
					flooredTarget === baseline
						? baseline
						: clampThinkingLevel(model, flooredTarget);
				if (THINKING_LEVEL_ORDER.indexOf(effective) < floorIndex) {
					effective = baseline;
				}

				if (effective !== previous) {
					await configure(tx, api.conversationId, { thinkingLevel: effective });
				}

				const active = effective !== baseline;
				if (active) {
					stateDoc.active = {
						provider: model.provider,
						api: model.api,
						modelId: model.id,
						baseline,
						applied: effective,
					};
				} else {
					delete stateDoc.active;
				}

				return { level: effective, floor: baseline, active };
			}, context);

			checkedByConv.add(api.conversationId);
			if (result.active) activeByConv.add(api.conversationId);
			else activeByConv.delete(api.conversationId);

			return { level: result.level, floor: result.floor };
		},

		async settle(conversationId, models, context) {
			if (
				!activeByConv.has(conversationId) &&
				checkedByConv.has(conversationId)
			)
				return;
			const open = options.getHarness();
			if (!open || open.closing) return;
			const conv = await open.durable.conversation(conversationId, context);
			if (!conv) return;

			await conv.commit(async (tx) => {
				const stateDoc = await tx.doc(AutoReasoningDoc, conversationId);
				const active = stateDoc.active;
				if (!active) return;
				delete stateDoc.active;

				const agentDoc = await tx.doc(AgentDoc, conversationId);
				const current: ModelThinkingLevel = agentDoc.thinkingLevel ?? "off";
				if (current !== active.applied) return;
				if (
					agentDoc.model?.provider !== active.provider ||
					agentDoc.model?.modelId !== active.modelId
				)
					return;
				const currentModel = models.getModel(active.provider, active.modelId);
				if (currentModel && currentModel.api !== active.api) return;

				await configure(tx, conversationId, { thinkingLevel: active.baseline });
			}, context);

			activeByConv.delete(conversationId);
			checkedByConv.add(conversationId);
		},
	};
}
