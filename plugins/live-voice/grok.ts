import type { VoiceContext, VoiceSession } from "./provider.ts";
import { GrokSession } from "./shared/grok/session.ts";

export async function start(ctx: VoiceContext): Promise<VoiceSession> {
	ctx.signal.throwIfAborted();
	const config = ctx.settings.grok;
	const { instructions } = ctx;
	const closed = new AbortController();
	let muted = false;
	let busy = false;
	const pending: { text: string; speak: boolean }[] = [];
	let playback = 0;
	let connecting = false;
	let session: GrokSession;

	function close() {
		if (closed.signal.aborted) return;
		ctx.signal.removeEventListener("abort", close);
		closed.abort();
		session.close();
	}

	function end(error?: Error) {
		if (closed.signal.aborted) return;
		close();
		ctx.end(error);
	}

	function interrupt() {
		playback++;
		ctx.emit({ type: "clear" });
	}

	async function hangUp() {
		const farewell = playback;
		try {
			await ctx.drain();
		} catch {
			if (farewell === playback) end(new Error("Grok playback failed"));
			return;
		}
		if (farewell === playback) end();
	}

	function disconnected(error: Error) {
		if (!config.autoResume || connecting) return end(error);
		interrupt();
		ctx.emit({ type: "notice", message: "Reconnecting to Grok…" });
		void connect(true).catch((failure: unknown) =>
			end(failure instanceof Error ? failure : error),
		);
	}

	async function connect(resumed: boolean) {
		connecting = true;
		let setupError: Error | undefined;
		const setup = new AbortController();
		const timeout = AbortSignal.timeout(20_000);
		const signal = AbortSignal.any([closed.signal, setup.signal, timeout]);
		session = new GrokSession({
			audio: (pcm) => ctx.emit({ type: "audio", data: pcm.toString("base64") }),
			audioDone: () => ctx.drain(),
			interrupt,
			endCall: () => void hangUp(),
			task: async (_id, request) => {
				try {
					return await ctx.delegate(request, undefined, request);
				} catch {
					// Tool errors go to xAI, not just to the caller.
					throw new Error(
						"Your agent may not have the task. Ask the caller to check the conversation.",
					);
				}
			},
			executeTool: (name, args, callId) =>
				ctx.tools.execute(name, args, callId, closed.signal),
			status() {},
			transcript: (role, text) => ctx.said(role, text),
			disconnected,
			error(error) {
				if (!connecting) return end(error);
				setupError = error;
				setup.abort();
			},
		});
		session.setMuted(muted);
		session.setPiBusy(busy);
		// Before the socket exists the worker can still be refreshing OAuth.
		// End a stalled reconnect rather than buffering microphone PCM forever.
		const expired = () => end(new Error("Grok voice connection timed out"));
		if (resumed) timeout.addEventListener("abort", expired, { once: true });
		try {
			const auth = resumed ? await ctx.refreshAuth() : ctx.auth;
			signal.throwIfAborted();
			await session.start(
				{
					url: `wss://api.x.ai/v1/realtime?model=${encodeURIComponent(config.model)}`,
					protocols: [],
					headers: { Authorization: `Bearer ${auth.token}` },
				},
				config,
				ctx.context,
				signal,
				ctx.tools.definitions.map((tool) => ({
					type: "function" as const,
					...tool,
				})),
				instructions,
				resumed,
			);
			signal.throwIfAborted();
			for (const { text, speak } of pending.splice(0))
				session.context(text, speak);
		} catch (error) {
			session.close();
			if (timeout.aborted) throw new Error("Grok voice connection timed out");
			throw setupError ?? error;
		} finally {
			timeout.removeEventListener("abort", expired);
			connecting = false;
		}
	}

	ctx.signal.addEventListener("abort", close, { once: true });
	try {
		await connect(false);
	} catch (error) {
		close();
		throw error;
	}
	function update(text: string, speak: boolean) {
		if (connecting) pending.push({ text, speak });
		else session.context(text, speak);
	}
	return {
		audio: (pcm) => session.appendAudio(pcm),
		mute(value) {
			muted = value;
			session.setMuted(value);
		},
		busy(value) {
			busy = value;
			session.setPiBusy(value);
		},
		announce: (text) => update(text, true),
		progress(text, reasoning) {
			if (text) update("Your agent’s progress update:\n" + text, true);
			else if (reasoning)
				update(
					"Your agent’s progress summary, not a completed result:\n" +
						reasoning,
					true,
				);
		},
		background: (text) => update(text, false),
		outcome: (text) => update(text, true),
		close,
	};
}
