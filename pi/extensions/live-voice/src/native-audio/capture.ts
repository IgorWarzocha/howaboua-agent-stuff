import { VoiceHelperClient } from "../providers/openai/helper.ts";
import type { VoiceConfig } from "../types.ts";
import {
	MAX_NATIVE_AUDIO_PCM_BYTES,
	nativeAudioWav,
} from "../voice-core/clips/wav.ts";

// The dictation helper supplies 24 kHz mono PCM without opening a network session.
export async function startCapture(
	onError: (error: Error) => void,
	config: VoiceConfig,
) {
	const helper = new VoiceHelperClient();
	const frames: Buffer[] = [];
	let bytes = 0;
	let failure: Error | undefined;
	let closing: Promise<void> | undefined;
	const close = () => {
		closing ??= helper.close();
		return closing;
	};
	await helper.start(config.openai.customRustBinariesDir);
	function fail(error: Error) {
		if (closing || failure) return;
		failure = error;
		void close();
		onError(error);
	}
	helper.onExit(fail);
	helper.onEvent((event) => {
		if (closing) return;
		if (event.type === "error") return fail(new Error(event.message));
		if (event.type !== "pcm") return;
		if (event.sample_rate !== 24_000 || event.num_channels !== 1)
			return fail(new Error("Unexpected microphone format."));
		const frame = Buffer.from(event.audio, "base64");
		bytes += frame.length;
		if (bytes > MAX_NATIVE_AUDIO_PCM_BYTES)
			return fail(
				new Error("Recording exceeded 50 MiB. Record a shorter clip."),
			);
		frames.push(frame);
	});
	const microphone =
		config.provider === "grok"
			? config.grok.microphone
			: config.provider === "openai"
				? config.openai.inputDevice
				: undefined;
	try {
		helper.send({
			type: "start_dictation",
			...(microphone ? { microphone } : {}),
		});
	} catch (error) {
		await close();
		throw error;
	}
	return {
		cancel: close,
		async stop() {
			try {
				await helper.stop();
				if (failure) throw failure;
				if (closing) throw new Error("Recording cancelled.");
				if (!bytes)
					throw new Error(
						"No audio recorded. Hold the microphone button longer.",
					);
				return nativeAudioWav(Buffer.concat(frames, bytes));
			} finally {
				await close();
			}
		},
	};
}
