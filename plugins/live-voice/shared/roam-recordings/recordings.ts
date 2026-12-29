// Shared Layer 1 registries for recorded/generated WAV audio clips.
import { type FacetSelf, plugin } from "@earendil-works/pi-roam/v1";

export const MAX_PROMPT_AUDIO_INPUT_BYTES = 50 * 1024 * 1024;

/** Finds a recording a message names as `[audio:<32hex>]`. */
export type RecordingSource = (id: string) => Buffer | undefined;

/** Wire-compatible `howaboua.openai-responses.recordings` v1, served by `codex-provider`. */
export const Recordings = plugin("howaboua.openai-responses").registry<
	RecordingSource,
	readonly RecordingSource[]
>("recordings", { version: 1 });

/** Standalone recording registry served by `google-interactions-provider-beta`. */
export const GoogleRecordings = plugin("howaboua.google-interactions").registry<
	RecordingSource,
	readonly RecordingSource[]
>("recordings", { version: 1 });

export type AudioInputCapability = {
	/** Model provider kind name (e.g. `"howaboua.openai-responses.provider"`). */
	readonly kind: string;
	readonly hearsAudio: (modelId: string) => boolean;
};

/** Served by `live-voice`; contributed by audio-capable model providers (`codex-provider`, `google-interactions`). */
export const AudioInputProviders = plugin("howaboua.live-voice").registry<
	AudioInputCapability | undefined,
	readonly AudioInputCapability[]
>("audio-input-providers", { version: 1 });

/** Contributes a recording reader to both Codex and Google Interactions (no-op if either is absent). */
export function contributeRecordingSource(
	target: Pick<FacetSelf, "contribute">,
	source: RecordingSource,
): void {
	target.contribute(Recordings, source);
	target.contribute(GoogleRecordings, source);
}
