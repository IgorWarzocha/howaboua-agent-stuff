import { NativeAudio } from "../providers/grok/audio/native.ts";
import type { VoiceConfig } from "../types.ts";
import { clipPcmChunks } from "./wav.ts";

export async function playNativeAudio(
	wav: Buffer,
	signal: AbortSignal,
	config: VoiceConfig,
): Promise<void> {
	if (signal.aborted) return;
	const audio = new NativeAudio();
	const speaker =
		config.provider === "grok"
			? config.grok.speaker
			: config.provider === "openai"
				? config.openai.outputDevice
				: undefined;
	const stop = () => {
		void audio.close();
	};
	signal.addEventListener("abort", stop, { once: true });
	let failure: Error | undefined;
	try {
		await audio.start(
			{
				onAudio() {},
				onError(error) {
					failure = error;
				},
			},
			{ playbackOnly: true, ...(speaker ? { outputDevice: speaker } : {}) },
		);
		for (const chunk of clipPcmChunks(wav)) audio.play(chunk);
		await audio.drain();
		if (failure) throw failure;
	} catch (error) {
		if (!signal.aborted) throw error;
	} finally {
		signal.removeEventListener("abort", stop);
		await audio.close();
	}
}
