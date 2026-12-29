import { type Context, withTicks } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import {
	type AgentChange,
	AgentDoc,
	type AgentState,
	type ConversationId,
} from "@earendil-works/pi-roam/v1/worker";
import type {
	OpenHarness,
	SessionObjects,
} from "@earendil-works/pi-roam/v1/worker/harness";
import type { AgentSettings } from "../contract.ts";

type Side = AgentSettings["side"];
type Main = Readonly<Pick<AgentState, "model" | "thinkingLevel">> | undefined;

/** The model and reasoning for threads and dreams: their own when chosen, else what the main conversation uses. */
export function sideAgent({ model, reasoning }: Side, main: Main) {
	const chosen = model
		? { provider: model.provider, modelId: model.model }
		: main?.model && { ...main.model };
	const level = reasoning ?? main?.thinkingLevel;
	return {
		...(chosen ? { model: chosen } : {}),
		...(level ? { thinkingLevel: level } : {}),
	} satisfies AgentChange;
}

/**
 * A session only loads models Roam has on record for it: the main conversation's and the default for new ones. No
 * branch is on record, so the side model becomes that default and the main conversation keeps its own by name.
 */
export async function loadSideModel(
	{ model, reasoning }: Side,
	open: OpenHarness,
	main: ConversationId,
	objects: SessionObjects | undefined,
	context: Context,
) {
	const agent = objects && withTicks(objects.agent, "configure");
	if (!model || !agent) return;
	const now = await open.durable.snapshot(AgentDoc, main, context);
	const thinking = now?.thinkingLevel ?? "off";
	if (now?.model)
		await agent.setModel(
			{
				conversation: conversationKey(main),
				model: {
					provider: now.model.provider as ProviderId,
					model: now.model.modelId as ModelId,
					thinking,
				},
			},
			context,
		);
	await agent.setModel(
		{ model: { ...model, thinking: reasoning ?? thinking } },
		context,
	);
	await open.ready(context);
}
