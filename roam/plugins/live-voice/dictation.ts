import type { VoiceContext, VoiceSession } from "./provider.ts";
import type { RecordingSubject } from "./recording-mention.ts";
import { record } from "./recordings.ts";
import { connect as openai } from "./dictation/openai.ts";
import { connect as grok } from "./dictation/grok.ts";
import { connect as gemini } from "./dictation/gemini.ts";

export interface Recording<T = string> {
	ready: Promise<void>;
	audio(pcm: Buffer): void;
	finish(): Promise<T>;
	close(): Promise<void>;
	recoverableText?(): string;
}

const adapters = { openai, grok, gemini };

type Dictated = { text: string; recording?: RecordingSubject };

function transcribed(recording: Recording): Recording<{ text: string }> {
	return {
		ready: recording.ready,
		audio: (pcm) => recording.audio(pcm),
		close: () => recording.close(),
		recoverableText: () => recording.recoverableText?.() ?? "",
		finish: async () => ({ text: (await recording.finish()).trim() }),
	};
}

export async function start(ctx: VoiceContext): Promise<VoiceSession> {
	ctx.signal.throwIfAborted();
	return listen(ctx, (fail) =>
		transcribed(adapters[ctx.settings.provider](ctx, fail)),
	);
}

/** Dictates a recording instead of text. */
export function recordClip(
	ctx: Pick<VoiceContext, "signal" | "end">,
	save: (pcm: Buffer) => RecordingSubject,
) {
	return listen(ctx, (fail) => record(save, fail));
}

async function listen(
	ctx: Pick<VoiceContext, "signal" | "end">,
	connect: (fail: (error: unknown) => void) => Recording<Dictated>,
): Promise<VoiceSession> {
	const { signal } = ctx;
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
	const recording = connect(fail);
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
				return await recording.finish();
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
