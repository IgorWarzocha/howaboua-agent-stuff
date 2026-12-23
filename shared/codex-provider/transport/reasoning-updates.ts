import {
	collapseConfigurationUpdates,
	isUpdate,
} from "../configuration-updates.ts";
import type { Api, Message, Model } from "@earendil-works/pi-ai";
import type { ResponsesBody } from "./openai-codex/types.ts";

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The selector and the pinned top-level effort can both differ from the sent effort. */
export function effectiveCodexEffort(body: ResponsesBody): string | undefined {
	const reasoning = body.input.findLast(isUpdate)?.["reasoning"];
	return isObject(reasoning) && typeof reasoning["effort"] === "string"
		? reasoning["effort"]
		: body.reasoning?.effort;
}

/** The effort the history starts with. Changing it would miss the whole cache. */
export function startingEffort(
	messages: readonly Message[],
	model: Model<Api>,
) {
	for (const message of messages)
		if (
			message.role === "assistant" &&
			message.provider === model.provider &&
			message.api === model.api &&
			message.model === model.id &&
			message.stopReason !== "error" &&
			message.stopReason !== "aborted" &&
			message.providerThinkingLevel !== undefined
		)
			return message.providerThinkingLevel;
	return undefined;
}

/** Run after replay too: native checkpoints can restore an update at the tail. */
export function normalizeCodexConfigurationUpdates<
	T extends {
		input: unknown[];
		model?: string | undefined;
		[key: string]: unknown;
	},
>(body: T, supportsEffortUpdates = true): T {
	if (!body.input.some(isUpdate)) return body;
	// A model switch is a new lane; native configuration is not portable to models without mid-convo effort updates.
	if (!supportsEffortUpdates)
		return { ...body, input: body.input.filter((item) => !isUpdate(item)) };
	if (
		body["truncation"] === "auto" ||
		(Array.isArray(body["context_management"]) &&
			body["context_management"].length > 0)
	) {
		throw new Error(
			"GPT-6 reasoning updates cannot use automatic truncation or server automatic compaction; use an explicit compaction_trigger",
		);
	}
	const input = collapseConfigurationUpdates(body.input);
	return { ...body, input };
}
