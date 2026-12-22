import type { Recording } from "../dictation.ts";
import type { VoiceContext } from "../provider.ts";
import { CodexDictationTranscriber } from "../shared/openai/transcriber.ts";

export function connect(
	{ auth }: VoiceContext,
	onError: (error: Error) => void,
): Recording {
	const transcriber = new CodexDictationTranscriber({ onError, onStatus() {} });
	return {
		ready: transcriber.start({
			headers: auth.headers,
			officialCodex: auth.baseUrl === "https://chatgpt.com/backend-api/codex",
			loginFailure: () =>
				new Error("Sign in to OpenAI Codex again to use dictation."),
		}),
		audio: (pcm) => transcriber.append(pcm),
		finish: async () => (await transcriber.finish()) ?? "",
		close: () => transcriber.close(),
	};
}
