import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { clipPcmChunks } from "../voice-core/clips/wav.ts";

export async function transcribeNativeAudio(
	ctx: ExtensionContext,
	wav: Buffer,
	signal: AbortSignal,
) {
	const { resolveCodexVoiceAuth } = await import("../providers/openai/auth.ts");
	const { CodexDictationTranscriber } =
		await import("../voice-core/openai/transcriber.ts");
	signal.throwIfAborted();
	const auth = await resolveCodexVoiceAuth(ctx);
	signal.throwIfAborted();
	let failure: Error | undefined;
	const session = new CodexDictationTranscriber({
		onError: (error) => {
			failure = error;
		},
		onStatus: () => {},
	});
	const cancel = () => void session.close();
	signal.addEventListener("abort", cancel, { once: true });
	try {
		await session.start(auth);
		signal.throwIfAborted();
		for (const chunk of clipPcmChunks(wav)) session.append(chunk);
		const text = (await session.finish("clip"))?.trim();
		signal.throwIfAborted();
		if (!text)
			throw (
				failure ??
				new Error("No transcript received. The clip is still in your draft.")
			);
		return text;
	} finally {
		signal.removeEventListener("abort", cancel);
		await session.close();
	}
}
