import type {
	VoiceEvent,
	VoiceInput,
	VoiceStart,
	VoiceTransfer,
} from "./contract.ts";
import type { VoiceContext, VoiceSession } from "./provider.ts";
import { isBase64 } from "./shared/base64.ts";

type Transport = Pick<VoiceContext, "emit" | "signal" | "drain" | "end"> & {
	/** Resolves once the page has let go of the caller's previous call. */
	takeOver: () => Promise<void>;
	/** Resolves once the caller is with the other conversation. */
	move: (to: Omit<VoiceTransfer, "type" | "id">) => Promise<void>;
};
type Notice = (state: "active" | "ended") => Promise<void>;
type Connect = (
	request: VoiceStart,
	transport: Transport,
	active: () => VoiceSession | undefined,
) => Promise<{ live: VoiceSession; notice?: Notice }>;

// One held Chord remote per recording. A hold can outlive its page briefly;
// the heartbeat also bounds a half-open connection without relying on release.
export function voiceChannel(
	output: (event: VoiceEvent) => void,
	connect: Connect,
) {
	const abort = new AbortController();
	const { signal } = abort;
	let started = false;
	let session: VoiceSession | undefined;
	let notice: Notice | undefined;
	let connected = false;
	let pendingNotice = Promise.resolve();
	function announce(state: "active" | "ended") {
		if (!notice) return;
		pendingNotice = notice(state).catch((error) =>
			console.error("Live Voice call notice failed", state, error),
		);
	}
	let finishing = false;
	let timeout: ReturnType<typeof setTimeout> | undefined;
	const drains = new Map<string, () => void>();
	const answers = new Map<string, PromiseWithResolvers<void>>();
	let serial = 0;
	let messages: string[] = [];
	function flush() {
		if (!messages.length || signal.aborted) return;
		const batch = messages;
		messages = [];
		output(
			batch.length === 1
				? { type: "data", data: batch[0]! }
				: { type: "batch", messages: batch },
		);
	}
	function emit(event: VoiceEvent) {
		if (signal.aborted) return;
		// Chord limits outstanding events. Keep a whole WebRTC context burst in order.
		if (event.type === "data") {
			if (!messages.length) queueMicrotask(flush);
			messages.push(event.data);
			return;
		}
		flush();
		output(event);
	}
	function close() {
		if (signal.aborted) return pendingNotice;
		clearTimeout(timeout);
		const prior = session;
		session = undefined;
		abort.abort();
		if (connected) announce("ended");
		for (const done of drains.values()) done();
		for (const answer of answers.values())
			answer.reject(new Error("The call ended first."));
		void prior?.close();
		return pendingNotice;
	}
	function end(error?: Error, partial?: string) {
		try {
			emit(
				error
					? {
							type: "error",
							message: error.message,
							...(partial ? { partial } : {}),
						}
					: { type: "ended" },
			);
		} finally {
			void close();
		}
	}
	function failed(reason: unknown) {
		end(
			reason instanceof Error ? reason : new Error("Voice connection failed."),
		);
	}
	function heartbeat() {
		clearTimeout(timeout);
		timeout = setTimeout(() => end(new Error("Voice connection lost.")), 35000);
	}
	function drain() {
		if (signal.aborted) return Promise.resolve();
		return new Promise<void>((resolve) => {
			const id = String(++serial);
			const timer = setTimeout(() => {
				drains.get(id)?.();
				end(new Error("Voice playback timed out."));
			}, 60000);
			drains.set(id, () => {
				clearTimeout(timer);
				drains.delete(id);
				resolve();
			});
			emit({ type: "drain", id });
		});
	}
	/** Asks the page and waits for its answer, or for the call to end. */
	async function ask(event: (id: string) => VoiceEvent) {
		signal.throwIfAborted();
		const id = String(++serial);
		const answer = Promise.withResolvers<void>();
		answers.set(id, answer);
		try {
			emit(event(id));
			await answer.promise;
		} finally {
			answers.delete(id);
		}
	}
	const takeOver = () => ask((id) => ({ type: "prepared", id }));
	const move = (to: Omit<VoiceTransfer, "type" | "id">) =>
		ask((id) => ({ type: "transfer", id, ...to }));
	async function open(request: VoiceStart) {
		const { live, notice: report } = await connect(
			request,
			{ signal, emit, drain, end, takeOver, move },
			() => session,
		);
		if (signal.aborted) {
			await live.close();
			return;
		}
		session = live;
		notice = report;
		emit({ type: "ready" });
	}
	async function finish(live: VoiceSession) {
		if (!live.finish) throw new Error("Not dictating.");
		finishing = true;
		emit({ type: "final", ...(await live.finish()) });
		await close();
	}
	function input(value: VoiceInput) {
		if (signal.aborted || !started) throw new Error("Voice session ended.");
		heartbeat();
		if (value.type === "ping") return;
		if (value.type === "drained") {
			// The worklet acknowledges the latest tail, including all earlier audio.
			if (drains.has(value.id))
				for (const [id, done] of drains) {
					done();
					if (id === value.id) break;
				}
			return;
		}
		if (value.type === "activate") {
			answers.get(value.id)?.resolve();
			return;
		}
		if (value.type === "moved") {
			if (value.error) answers.get(value.id)?.reject(new Error(value.error));
			else answers.get(value.id)?.resolve();
			return;
		}
		if (!session || finishing) return;
		try {
			switch (value.type) {
				case "connected":
					if (!connected && notice) {
						connected = true;
						announce("active");
					}
					break;
				case "finish":
					void finish(session).catch(failed);
					break;
				case "mute":
					session.mute?.(value.muted);
					break;
				case "data":
					session.data?.(value.data);
					break;
				case "audio": {
					if (value.data.length > 64000 || !isBase64(value.data, "canonical"))
						throw new Error("Invalid microphone data.");
					const pcm = Buffer.from(value.data, "base64");
					if (pcm.length % 2) throw new Error("Incomplete microphone sample.");
					session.audio(pcm);
					break;
				}
			}
		} catch (error) {
			failed(error);
		}
	}
	return {
		close,
		input,
		start(request: VoiceStart) {
			if (started || signal.aborted)
				throw new Error("Start a new voice session.");
			started = true;
			heartbeat();
			void open(request).catch(failed);
		},
	};
}
