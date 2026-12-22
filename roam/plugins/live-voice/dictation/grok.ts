import type { Recording } from "../dictation.ts";
import type { VoiceContext } from "../provider.ts";
import { GrokDictationController } from "../shared/grok/dictation.ts";

export function connect(
	ctx: VoiceContext,
	onError: (error: Error) => void,
): Recording {
	const dictation = new GrokDictationController();
	let preview = "";
	dictation.onChange = () => {
		const { text, error } = dictation.state();
		if (error) onError(new Error(error));
		else if (text !== preview) {
			preview = text;
			ctx.emit({ type: "preview", text });
		}
	};
	// The browser owns capture. The shared Grok controller only consumes microphone input.
	let receive: ((pcm: Buffer) => void) | undefined;
	const ready = dictation.start(
		async () => ctx.auth.token,
		ctx.settings.grok.language,
		{
			async start({ onAudio }) {
				receive = onAudio;
			},
			async close() {
				receive = undefined;
			},
			play() {},
			clear() {},
			async drain() {},
			setMuted() {},
		},
	);
	return {
		ready,
		audio: (pcm) => receive?.(pcm),
		recoverableText: () => preview,
		async finish() {
			const deadline = Promise.withResolvers<never>();
			const timer = setTimeout(
				() =>
					deadline.reject(
						new Error(
							"Grok did not return a final transcript. Try dictating again.",
						),
					),
				10_000,
			);
			try {
				return await Promise.race([dictation.finish(), deadline.promise]);
			} finally {
				clearTimeout(timer);
			}
		},
		close() {
			dictation.onChange = undefined;
			return dictation.cancel();
		},
	};
}
