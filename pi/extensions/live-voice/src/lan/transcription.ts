import type { ServerResponse } from "node:http";
import { readNativeAudio } from "../native-audio/storage.ts";
import { nativeAudioClips } from "../voice-core/clips/token.ts";
import type { LanVoiceDraft } from "./draft.ts";
import { LanVoiceRequestError } from "./http-protocol.ts";

/** Only an explicit request for an unchanged draft may send saved audio to OpenAI. */
export function createLanTranscription(
	available: () => boolean,
	transcribe: (wav: Buffer, signal: AbortSignal) => Promise<string>,
) {
	let pending: AbortController | undefined;
	return {
		cancel() {
			pending?.abort();
		},
		async replace(
			response: ServerResponse,
			draft: LanVoiceDraft,
			clientId: string,
			body: Record<string, unknown>,
			retentionDays: number,
		) {
			if (!available() || pending || response.destroyed)
				throw new LanVoiceRequestError(
					409,
					"Transcription is unavailable right now.",
				);
			draft.sync();
			const { text, revision } = draft.snapshot();
			const clip = nativeAudioClips(text).find(
				({ id, index }) => id === body["id"] && index === body["index"],
			);
			if (!clip || revision !== body["revision"])
				throw new LanVoiceRequestError(
					409,
					"Draft changed. Select the audio clip again.",
				);
			const controller = new AbortController();
			pending = controller;
			const cancel = () => controller.abort();
			response.once("close", cancel);
			try {
				const wav = await readNativeAudio(clip.id, retentionDays);
				draft.sync();
				controller.signal.throwIfAborted();
				if (!available())
					throw new LanVoiceRequestError(
						409,
						"Transcription is unavailable right now.",
					);
				const transcript = await transcribe(wav, controller.signal);
				controller.signal.throwIfAborted();
				if (!available())
					throw new LanVoiceRequestError(
						409,
						"Session changed. Select the audio clip again.",
					);
				const edited =
					text.slice(0, clip.index) +
					transcript +
					text.slice(clip.index + clip.token.length);
				pending = undefined;
				return draft.update(clientId, edited, revision);
			} catch (error) {
				if (controller.signal.aborted)
					throw new LanVoiceRequestError(
						409,
						"Transcription cancelled. Review the draft and try again.",
					);
				throw error;
			} finally {
				response.off("close", cancel);
				pending = undefined;
			}
		},
	};
}
