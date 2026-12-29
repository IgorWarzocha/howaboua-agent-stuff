import { plugin } from "@earendil-works/pi-roam/v1";

export type InlineAudioCapability = {
	/** Model provider kind name (e.g. `"howaboua.openai-responses.provider"`). */
	readonly kind: string;
	readonly supportsInlineAudio: (modelId: string) => boolean;
};

/** Optional capabilities telling PCC which provider/model pairs accept OpenAI Responses inline audio cell output. */
export const PccInlineAudio = plugin("howaboua.pcc").registry<
	InlineAudioCapability | undefined,
	readonly InlineAudioCapability[]
>("inline-audio", { version: 1 });
