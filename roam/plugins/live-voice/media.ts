import {
	awaitWithContext,
	type Context,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import type { Access, Action } from "@earendil-works/pi-roam/v1/web";
import type {
	VoiceArrival,
	VoiceChannel,
	VoiceControlsSettings,
	VoiceEvent,
	VoiceInput,
	VoiceMode,
} from "./contract.ts";
import { PcmAudio } from "./media/pcm.ts";
import { RealtimePeer } from "./media/rtc.ts";

type Channel = Pick<
	Access<typeof VoiceChannel, "send">,
	"start" | "input" | "stop" | "output"
>;
export interface VoiceHandle {
	/** Lets the destination connect, once this page has left the previous call. */
	activate(id: string): void;
	/** Answers a transfer. Without an error the caller has gone and the call closes. */
	moved(id: string, error?: string): Promise<void>;
	mute(muted: boolean): void;
	silence(silenced: boolean): void;
	resume(): void;
	finish(): void;
	close(): void;
}
export interface MediaLink {
	send(input: VoiceInput): void;
	fail(error: unknown): void;
	paused(paused: boolean): void;
	opened(): void;
}

export function startVoice(
	ref: Channel,
	action: Action,
	settings: VoiceControlsSettings | undefined,
	mode: VoiceMode,
	onEvent: (event: VoiceEvent) => void,
	arrival?: VoiceArrival,
): VoiceHandle {
	const call = new BrowserCall(ref, onEvent, mode, arrival);
	// One action keeps this exact hold for the whole call. Enter from the gesture
	// so AudioContext.resume() still has the browser's activation.
	void action
		.overlap((ctx) => call.run(ctx, settings))
		.then((result) => {
			if (result.kind === "failed") call.fail(new Error(result.error));
		});
	return call;
}

class BrowserCall implements VoiceHandle, MediaLink {
	private readonly ref: Channel;
	private readonly onEvent: (event: VoiceEvent) => void;
	private readonly mode: VoiceMode;
	private readonly arrival: VoiceArrival | undefined;
	private readonly lifetime = new AbortController();
	private readonly done = Promise.withResolvers<void>();
	private context?: Context;
	private stream?: MediaStream;
	private pcm?: PcmAudio;
	private rtc?: RealtimePeer;
	private providerReady = false;
	private channelOpen = false;
	private finishing = false;
	private muted = false;
	private silenced = false;
	private suppressed = false;
	private deadline?: number;
	private heartbeat?: number;
	private pending = 0;
	private started = false;
	private remoteEnded = false;

	constructor(
		ref: Channel,
		onEvent: (event: VoiceEvent) => void,
		mode: VoiceMode,
		arrival: VoiceArrival | undefined,
	) {
		this.arrival = arrival;
		this.ref = ref;
		this.onEvent = onEvent;
		this.mode = mode;
	}

	async run(parent: Context, settings: VoiceControlsSettings | undefined) {
		const signal = this.lifetime.signal;
		const ctx = (this.context = withAbortSignal(signal, parent));
		window.addEventListener("pagehide", () => this.end({ type: "ended" }), {
			signal,
		});
		try {
			if (!navigator.mediaDevices?.getUserMedia)
				throw new Error(
					"Open Pi over HTTPS in a browser that supports microphone access.",
				);
			const openai = this.mode === "call" && settings?.provider === "openai";
			this.muted =
				this.mode === "call" &&
				settings?.provider === "gemini" &&
				settings.manual;
			if (openai)
				this.rtc = new RealtimePeer(
					this,
					settings.openaiModel === "api-live-1.1",
				);
			else this.pcm = new PcmAudio(this);
			await awaitWithContext(this.microphone(), ctx);
			signal.throwIfAborted();
			this.deadline = window.setTimeout(
				() => this.fail(new Error("Voice did not connect in time.")),
				this.mode === "call" ? 180_000 : 60_000,
			);
			const offer =
				this.rtc && this.stream
					? await awaitWithContext(this.rtc.offer(this.stream), ctx)
					: undefined;
			await this.ref.output.on(({ value }) => this.receive(value), ctx);
			signal.throwIfAborted();
			this.started = true;
			this.heartbeat = window.setInterval(
				() => this.send({ type: "ping" }),
				10_000,
			);
			await this.ref.start(
				{
					mode: this.mode,
					...(offer ? { offer } : {}),
					...(this.arrival ? { arrival: this.arrival } : {}),
				},
				ctx,
			);
			await this.done.promise;
		} finally {
			// A failed start may leave both hardware and a worker open. Release devices
			// immediately, even if the stop request itself has to time out.
			if (!signal.aborted) this.stopDevices();
			if (this.started && !this.remoteEnded)
				await this.ref.stop(withAbortSignal(AbortSignal.timeout(5000), parent));
		}
	}

	private async microphone() {
		const stream = await navigator.mediaDevices.getUserMedia({
			audio: {
				channelCount: 1,
				echoCancellation: true,
				noiseSuppression: true,
				autoGainControl: true,
			},
		});
		// A browser permission prompt cannot be cancelled by an AbortSignal.
		if (this.lifetime.signal.aborted) {
			for (const track of stream.getTracks()) track.stop();
			return;
		}
		this.stream = stream;
		for (const track of stream.getAudioTracks()) {
			track.enabled = this.mode === "dictation";
			track.onended = () =>
				this.fail(new Error("The microphone disconnected."));
		}
		if (this.pcm) {
			await this.pcm.connect(stream);
			if (this.mode === "call") this.pcm.mute(true);
			this.silence(this.silenced);
		}
	}

	send(input: VoiceInput) {
		if (!this.context || this.lifetime.signal.aborted) return;
		// Pipeline calls in order. Waiting for each round trip would throttle speech
		// on remote connections. Never replay a frame after an uncertain outcome.
		if (this.pending >= 128) {
			this.fail(
				new Error("The voice connection cannot keep up with the audio."),
			);
			return;
		}
		this.pending++;
		void this.ref.input(input, this.context).then(() => {
			this.pending--;
		}, this.fail);
	}

	private receive(event: VoiceEvent) {
		if (this.lifetime.signal.aborted) return;
		try {
			switch (event.type) {
				case "answer":
					this.rtc?.answer(event.sdp);
					break;
				case "data":
					this.rtc?.send(event.data);
					break;
				case "batch":
					for (const data of event.messages) this.rtc?.send(data);
					break;
				case "audio":
					this.pcm?.play(event.data);
					break;
				case "clear":
					this.pcm?.clear();
					break;
				case "drain":
					(this.pcm ?? this.rtc)?.drain(event.id);
					break;
				case "suppress":
					this.suppressed = event.suppressed;
					this.silence(this.silenced);
					break;
				case "ready":
					this.providerReady = true;
					this.ready();
					break;
				case "final":
				case "ended":
				case "error":
					this.remoteEnded = true;
					this.end(event);
					break;
				default:
					this.onEvent(event);
			}
		} catch (error) {
			this.fail(error);
		}
	}

	opened() {
		this.channelOpen = true;
		this.ready();
	}
	private ready() {
		if (!this.providerReady || (this.rtc && !this.channelOpen)) return;
		window.clearTimeout(this.deadline);
		// WebRTC sends directly to OpenAI. Gate its track until we can also receive
		// events, matching the native peer's data-channel-open boundary.
		if (this.mode === "call") {
			this.send({ type: "connected" });
			this.pcm?.mute(this.muted);
			for (const track of this.stream?.getAudioTracks() ?? [])
				track.enabled = !this.muted;
		}
		this.pcm?.ready();
		if (this.finishing) this.submit();
		else this.onEvent({ type: "ready" });
	}
	paused(paused: boolean) {
		if (!this.lifetime.signal.aborted) this.onEvent({ type: "paused", paused });
	}
	resume() {
		(this.pcm ?? this.rtc)?.resume();
	}
	silence(silenced: boolean) {
		this.silenced = silenced;
		(this.pcm ?? this.rtc)?.silence(this.suppressed || silenced);
	}
	mute(muted: boolean) {
		if (this.mode !== "call" || !this.providerReady || this.muted === muted)
			return;
		this.muted = muted;
		for (const track of this.stream?.getAudioTracks() ?? [])
			track.enabled = !muted;
		this.pcm?.mute(muted);
		this.send({ type: "mute", muted });
	}

	activate(id: string) {
		this.send({ type: "activate", id });
	}
	async moved(id: string, error?: string) {
		if (!this.context) return;
		try {
			await this.ref.input(
				{
					type: "moved",
					id,
					...(error ? { error: error.slice(0, 1000) } : {}),
				},
				this.context,
			);
		} finally {
			if (!error) this.close();
		}
	}

	finish() {
		if (
			this.finishing ||
			this.mode !== "dictation" ||
			this.lifetime.signal.aborted
		)
			return;
		if (!this.started) {
			this.end({ type: "ended" });
			return;
		}
		this.finishing = true;
		this.stopDevices();
		if (this.providerReady) this.submit();
	}
	private submit() {
		this.deadline = window.setTimeout(
			() => this.fail(new Error("Dictation did not finish in time.")),
			120_000,
		);
		this.send({ type: "finish" });
	}
	private stopDevices() {
		for (const track of this.stream?.getTracks() ?? []) track.stop();
		this.pcm?.close();
		this.rtc?.close();
	}
	fail = (error: unknown) =>
		this.end({
			type: "error",
			message: error instanceof Error ? error.message : String(error),
		});
	close() {
		this.end();
	}
	private end(event?: VoiceEvent) {
		if (this.lifetime.signal.aborted) return;
		this.lifetime.abort();
		window.clearInterval(this.heartbeat);
		window.clearTimeout(this.deadline);
		this.stopDevices();
		this.done.resolve();
		if (event) this.onEvent(event);
	}
}
