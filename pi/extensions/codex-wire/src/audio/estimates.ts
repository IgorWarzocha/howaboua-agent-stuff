import type { AudioDuration } from "./duration.js";

// Responses hydrates recordings as 24 kHz mono PCM16.
export const MAX_AUDIO_SECONDS = 20 * 60;
export const AUDIO_TOKENS_PER_SECOND = 10;
export const MAX_AUDIO_CONTEXT_TOKENS =
	MAX_AUDIO_SECONDS * AUDIO_TOKENS_PER_SECOND;
export const RESPONSES_AUDIO_SAMPLE_RATE = 24_000;

function normalizedSamples(seconds: number | undefined): number | undefined {
	if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0)
		return undefined;
	const scaled = seconds * RESPONSES_AUDIO_SAMPLE_RATE;
	// Avoid adding a sample to an exact 24 kHz duration after a seconds round-trip.
	const nearest = Math.round(scaled);
	return nearest / RESPONSES_AUDIO_SAMPLE_RATE === seconds
		? nearest
		: Math.ceil(scaled);
}

function tokensForSamples(samples: number): number {
	return Math.ceil(
		samples / (RESPONSES_AUDIO_SAMPLE_RATE / AUDIO_TOKENS_PER_SECOND),
	);
}

/** Inline fallback counts the whole data URL. File references have no encoded size. */
export function estimateAudioContextTokens(
	durationSeconds: number | undefined,
	encodedBytes?: number,
): number {
	const samples = normalizedSamples(durationSeconds);
	if (encodedBytes !== undefined) {
		return samples !== undefined
			? tokensForSamples(samples)
			: Math.min(MAX_AUDIO_CONTEXT_TOKENS, Math.ceil(encodedBytes / 4));
	}
	return samples === undefined
		? MAX_AUDIO_CONTEXT_TOKENS
		: Math.min(MAX_AUDIO_CONTEXT_TOKENS, tokensForSamples(samples));
}

export function estimateHydratedAudioBytes(
	durationSeconds: number | undefined,
): number {
	const samples = normalizedSamples(durationSeconds);
	return 2 * (samples ?? MAX_AUDIO_SECONDS * RESPONSES_AUDIO_SAMPLE_RATE);
}

export function inlineAudioEstimates(
	encodedBytes: number,
	probe?: AudioDuration,
) {
	const durationSeconds =
		probe?.source === "probed" ? probe.durationSeconds : undefined;
	const samples = normalizedSamples(durationSeconds);
	return {
		contextTokens: estimateAudioContextTokens(
			probe?.source === "available" ? undefined : probe?.durationSeconds,
			encodedBytes,
		),
		toolTokens:
			samples === undefined
				? Math.ceil(encodedBytes / 4)
				: tokensForSamples(samples),
		hydratedBytes: estimateHydratedAudioBytes(durationSeconds),
	};
}
