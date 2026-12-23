import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
	cleanupNativeAudio,
	nativeAudioSize,
	readNativeAudioSync,
	retainNativeAudio,
} from "./storage.ts";
import {
	isNativeAudioId,
	nativeAudioClips,
} from "../voice-core/clips/token.ts";
import { MAX_NATIVE_AUDIO_WAV_BYTES } from "../voice-core/clips/wav.ts";

export function supportsNativeAudio(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
): boolean {
	let supported = false;
	pi.events.emit("pi-codex-provider:native-audio:v1", {
		model: ctx.model,
		accept: () => {
			supported = true;
		},
	});
	return supported;
}

export function registerNativeAudio(
	pi: ExtensionAPI,
	retentionDays: () => number,
) {
	const unregister = pi.events.on("pi-voice:native-audio:v1", (request) => {
		if (
			!request ||
			typeof request !== "object" ||
			!("id" in request) ||
			!isNativeAudioId(request.id) ||
			!("accept" in request) ||
			typeof request.accept !== "function"
		)
			return;
		const resolve =
			"sizeOnly" in request && request.sizeOnly === true
				? nativeAudioSize
				: readNativeAudioSync;
		request.accept(resolve(request.id, retentionDays()));
	});

	function assertSubmission(text: string, ctx: ExtensionContext) {
		const clips = nativeAudioClips(text);
		if (!clips.length) return;
		if (!supportsNativeAudio(pi, ctx))
			throw new Error(
				"Switch to GPT-6.3 Astra through Codex or remove the audio clips.",
			);
		const days = retentionDays();
		let bytes = 0;
		for (const { id } of clips) {
			const size = nativeAudioSize(id, days);
			if (!size)
				throw new Error(
					"An audio clip expired or is missing. Remove it before sending.",
				);
			bytes += size;
			if (bytes > MAX_NATIVE_AUDIO_WAV_BYTES)
				throw new Error("Audio exceeds 50 MiB. Send fewer clips at once.");
		}
		// Queued follow-ups are recallable before message_start. Removing a
		// recalled copy must not delete a clip already submitted to that queue.
		for (const { id } of clips) retainNativeAudio(id);
	}

	return {
		unregister,
		assertSubmission,
		async cleanup(ctx: ExtensionContext) {
			try {
				await cleanupNativeAudio(retentionDays());
			} catch (error) {
				ctx.ui.notify(`Audio cleanup failed: ${String(error)}`, "warning");
			}
		},
	};
}
