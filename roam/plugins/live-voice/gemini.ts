import type { VoiceContext, VoiceSession } from "./provider.ts";
import { geminiInputTranscription } from "./settings.ts";
import { GeminiCall } from "./shared/gemini/call.ts";

export async function start(ctx: VoiceContext): Promise<VoiceSession> {
	const {
		signal,
		settings: { gemini },
	} = ctx;
	signal.throwIfAborted();
	const notice = (message: string) => ctx.emit({ type: "notice", message });
	const call = new GeminiCall(
		gemini,
		{
			play: (pcm) => ctx.emit({ type: "audio", data: pcm.toString("base64") }),
			clear: () => ctx.emit({ type: "clear" }),
			drain: ctx.drain,
		},
		{
			fail: (error) =>
				ctx.end(
					error instanceof Error ? error : new Error("Gemini Live failed"),
				),
			end: () => ctx.end(),
			transcript: ({ role, text }) => ctx.said(role, text),
			warn: notice,
			recoveryNotice: notice,
		},
	);
	let closing: Promise<void> | undefined;
	function close(): Promise<void> {
		signal.removeEventListener("abort", cancel);
		return (closing ??= call.close());
	}
	function cancel() {
		void close();
	}
	signal.addEventListener("abort", cancel, { once: true });
	try {
		await call.connect(ctx.auth.token, signal, {
			refreshKey: async () => (await ctx.refreshAuth()).token,
			instructions: ctx.instructions,
			context: ctx.context,
			inputAudioTranscription: geminiInputTranscription(gemini, "conversation"),
			delegate: (request) => ctx.delegate(request, undefined, request),
			tools: ctx.tools,
		});
		signal.throwIfAborted();
		call.greet(ctx.arrived);
	} catch (error) {
		await close();
		throw error;
	}
	let muted = gemini.activityDetection === "manual";
	return {
		audio(pcm) {
			if (!muted) call.appendAudio(pcm);
		},
		mute(next) {
			if (next && !muted) call.pauseAudio();
			muted = next;
		},
		announce: (text) => call.context(text, true),
		progress(text, reasoning) {
			if (text)
				call.background("Your agent’s progress, background only:\n" + text);
			if (reasoning)
				call.background(
					"Your agent’s reasoning summary, background only:\n" + reasoning,
				);
		},
		background: (text) => call.background(text),
		outcome: (text) => call.outcome(text),
		close,
	};
}
