import { audioWorkletPath } from "../plugin.ts";
import type { MediaLink } from "../media.ts";

type WorkletMessage =
	| { type: "capture"; epoch: number; pcm: ArrayBuffer }
	| { type: "rendered"; id: string; endTime: number }
	| { type: "playback_overflow" };

// The shared worklet sends 20 ms (960 byte) frames. Each frame encodes without
// padding, so adjacent frames can be joined even when startup buffered speech.
const FRAMES_PER_SECOND = 50;

export class PcmAudio {
	private readonly link: MediaLink;
	private readonly context = new AudioContext({ latencyHint: "balanced" });
	private node?: AudioWorkletNode;
	private epoch = 0;
	private readonly frames: string[] = [];
	private live = false;
	private closed = false;
	private drainTimer?: number;

	constructor(link: MediaLink) {
		this.link = link;
		this.context.onstatechange = () =>
			link.paused(this.context.state !== "running");
		this.resume();
	}

	async connect(stream: MediaStream) {
		await this.context.audioWorklet.addModule(audioWorkletPath);
		if (this.closed) return;
		const node = (this.node = new AudioWorkletNode(
			this.context,
			"pi-lan-voice",
			{ outputChannelCount: [1] },
		));
		node.onprocessorerror = () =>
			this.link.fail(new Error("Browser audio stopped working."));
		node.port.onmessage = ({ data }: MessageEvent<WorkletMessage>) =>
			this.receive(data);
		this.context.createMediaStreamSource(stream).connect(node);
		node.connect(this.context.destination);
		this.link.paused(this.context.state !== "running");
	}

	private receive(message: WorkletMessage) {
		if (this.closed) return;
		switch (message.type) {
			case "capture":
				if (message.epoch !== this.epoch) return;
				this.frames.push(
					btoa(String.fromCharCode(...new Uint8Array(message.pcm))),
				);
				if (this.live && this.frames.length >= 3) this.flush();
				break;
			case "rendered":
				this.rendered(message.id, message.endTime);
				break;
			case "playback_overflow":
				this.link.fail(
					new Error("The browser could not play audio fast enough."),
				);
				break;
		}
	}

	private rendered(id: string, endTime: number) {
		if (this.closed) return;
		// The worklet has rendered the tail, but the device may still be playing it.
		const played =
			this.context.getOutputTimestamp?.().contextTime ??
			this.context.currentTime -
				this.context.baseLatency -
				(this.context.outputLatency || 0);
		if (played >= endTime) this.link.send({ type: "drained", id });
		else
			this.drainTimer = window.setTimeout(() => this.rendered(id, endTime), 10);
	}

	ready() {
		this.live = true;
		this.flush();
	}
	private flush() {
		while (this.frames.length)
			this.link.send({
				type: "audio",
				data: this.frames.splice(0, FRAMES_PER_SECOND).join(""),
			});
	}

	mute(muted: boolean) {
		if (this.live) this.flush();
		else this.frames.length = 0;
		this.node?.port.postMessage({
			type: "input_muted",
			epoch: ++this.epoch,
			muted,
		});
	}
	silence(suppressed: boolean) {
		this.node?.port.postMessage({ type: "speaker_suppressed", suppressed });
	}
	play(data: string) {
		const pcm = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer;
		this.node?.port.postMessage(pcm, [pcm]);
	}
	drain(id: string) {
		this.node?.port.postMessage({ type: "drain", id });
	}
	clear() {
		this.node?.port.postMessage({ type: "clear" });
	}
	resume() {
		void this.context.resume().catch((error: unknown) => {
			// Closing during a permission prompt rejects a pending resume too.
			if (!this.closed) this.link.fail(error);
		});
	}
	close() {
		if (this.closed) return;
		this.closed = true;
		window.clearTimeout(this.drainTimer);
		if (this.live) this.flush();
		this.context.onstatechange = null;
		this.node?.port.close();
		this.node?.disconnect();
		void this.context.close().catch(this.link.fail);
	}
}
