import {
	readNativeAudio,
	removeNativeAudio,
	saveNativeAudio,
} from "../native-audio/storage.ts";
import { nativeAudioClips } from "../voice-core/clips/token.ts";
import {
	MAX_NATIVE_AUDIO_PCM_BYTES,
	nativeAudioWav,
} from "../voice-core/clips/wav.ts";
import type { LanDictationHandle } from "./bridge.ts";

/** The same mono 24 kHz PCM frames as dictation, never routed to a provider. */
export function recordLanNativeAudio(
	onError: (error: Error) => void,
): LanDictationHandle {
	let pcm = Buffer.alloc(0);
	let size = 0;
	let cancelled = false;
	return {
		append(frame) {
			const required = size + frame.length;
			if (required > MAX_NATIVE_AUDIO_PCM_BYTES) {
				onError(new Error("Audio clip exceeds 50 MiB."));
				return;
			}
			// Bound allocations even if a browser sends very small frames.
			if (required > pcm.length) {
				const capacity = Math.min(
					MAX_NATIVE_AUDIO_PCM_BYTES,
					Math.max(required, 48000, pcm.length * 2),
				);
				const grown = Buffer.alloc(capacity);
				pcm.copy(grown);
				pcm = grown;
			}
			frame.copy(pcm, size);
			size = required;
		},
		async finish() {
			if (!size)
				throw new Error(
					"No audio recorded. Check your microphone and try again.",
				);
			const clip = await saveNativeAudio(nativeAudioWav(pcm.subarray(0, size)));
			if (!cancelled) return clip.token;
			await removeNativeAudio(clip.id);
			return undefined;
		},
		async cancel() {
			cancelled = true;
			pcm = Buffer.alloc(0);
		},
	};
}

export async function readLanDraftAudio(
	text: string,
	id: string | null,
	retentionDays: number,
): Promise<Buffer | undefined> {
	if (!id || !nativeAudioClips(text).some((clip) => clip.id === id))
		return undefined;
	return readNativeAudio(id, retentionDays).catch(() => undefined);
}

/** Ordinary edits (including cut/paste) must not erase clips. */
export async function removeLanDraftAudio(
	previous: string,
	current: string,
	requested: unknown,
): Promise<void> {
	if (!Array.isArray(requested) || !requested.length) return;
	const removed = new Set(nativeAudioClips(previous).map(({ id }) => id));
	for (const { id } of nativeAudioClips(current)) removed.delete(id);
	const explicit = new Set<unknown>(requested);
	for (const id of removed) if (explicit.has(id)) await removeNativeAudio(id);
}
