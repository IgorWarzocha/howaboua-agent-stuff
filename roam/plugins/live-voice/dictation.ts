import type { VoiceContext, VoiceSession } from "./provider.ts";
import { connect as openai } from "./dictation/openai.ts";
import { connect as grok } from "./dictation/grok.ts";
import { connect as gemini } from "./dictation/gemini.ts";

export interface Recording {
	ready: Promise<void>;
	audio(pcm: Buffer): void;
	finish(): Promise<string>;
	close(): Promise<void>;
	recoverableText?(): string;
}

const adapters = { openai, grok, gemini };

export async function start(ctx: VoiceContext): Promise<VoiceSession> {
	const { signal } = ctx;
	const connect = adapters[ctx.settings.provider];
	signal.throwIfAborted();
	// Setup and finish reject their own promises. Only recording errors are unsolicited.
	let listening = false;
	function fail(error: unknown) {
		if (!listening) return;
		listening = false;
		ctx.end(
			error instanceof Error ? error : new Error(String(error)),
			recording.recoverableText?.(),
		);
	}
	const recording = connect(ctx, fail);
	let closing: Promise<void> | undefined;
	function cancel() {
		void close();
	}
	function close() {
		listening = false;
		signal.removeEventListener("abort", cancel);
		return (closing ??= recording.close());
	}
	signal.addEventListener("abort", cancel, { once: true });
	try {
		await recording.ready;
		signal.throwIfAborted();
		listening = true;
	} catch (error) {
		await close();
		throw error;
	}
	return {
		audio(pcm) {
			if (!listening) return;
			try {
				recording.audio(pcm);
			} catch (error) {
				fail(error);
			}
		},
		async finish() {
			listening = false;
			try {
				const text = await recording.finish();
				return signal.aborted ? "" : text.trim();
			} catch (error) {
				const partial = recording.recoverableText?.();
				if (partial && !signal.aborted)
					ctx.end(
						error instanceof Error ? error : new Error(String(error)),
						partial,
					);
				throw error;
			}
		},
		close,
	};
}
