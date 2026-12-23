import type { Recording } from "../dictation.ts";
import type { VoiceContext } from "../provider.ts";
import {
	GEMINI_TRANSCRIBE_MODEL,
	geminiInputTranscription,
} from "../settings.ts";
import { GeminiDictation } from "../shared/gemini/dictation.ts";

export function connect(
	ctx: VoiceContext,
	onError: (error: Error) => void,
): Recording {
	const dictation = new GeminiDictation({
		key: ctx.auth.token,
		model: GEMINI_TRANSCRIBE_MODEL,
		inputAudioTranscription: geminiInputTranscription(
			ctx.settings.gemini,
			"dictation",
		),
		onPartial: (text) => ctx.emit({ type: "preview", text }),
		onError,
	});
	return {
		ready: dictation.ready,
		audio: (pcm) => dictation.appendAudio(pcm),
		finish: () => dictation.finish(),
		close: () => dictation.close(),
		recoverableText: () => dictation.finalizedText,
	};
}
