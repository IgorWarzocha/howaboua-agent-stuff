import type { MediaLink } from "../media.ts";

function decodeEvent(data: unknown) {
	const text =
		data instanceof ArrayBuffer
			? new TextDecoder("utf-8", { fatal: true }).decode(data)
			: data;
	if (typeof text !== "string")
		throw new Error("Unexpected OpenAI voice event.");
	const parsed: unknown = JSON.parse(text);
	if (!parsed || typeof parsed !== "object" || !("type" in parsed))
		throw new Error("Missing OpenAI event type.");
	return { text, type: parsed.type };
}

export class RealtimePeer {
	private readonly link: MediaLink;
	private readonly apiLive: boolean;
	private readonly speaker = new Audio();
	private readonly peer = new RTCPeerConnection();
	private readonly channel: RTCDataChannel;
	private readonly pending: string[] = [];
	private openTimer?: number;
	private playing = false;
	private drainId: string | undefined;
	private closed = false;

	constructor(link: MediaLink, apiLive: boolean) {
		this.link = link;
		this.apiLive = apiLive;
		this.channel = this.peer.createDataChannel("oai-events");
		this.channel.binaryType = "arraybuffer";
		this.peer.ontrack = ({ track }) => {
			if (this.closed) return;
			this.speaker.srcObject = new MediaStream([track]);
			this.resume();
		};
		this.speaker.onpause = () => {
			if (!this.closed) link.paused(true);
		};
		this.peer.onconnectionstatechange = () => {
			if (this.peer.connectionState === "failed")
				link.fail(new Error("The voice connection failed."));
		};
		this.channel.onerror = () =>
			link.fail(new Error("Could not exchange voice events with OpenAI."));
		this.channel.onclose = () =>
			link.fail(new Error("OpenAI closed the voice connection."));
		this.channel.onopen = () => {
			window.clearTimeout(this.openTimer);
			try {
				for (const data of this.pending.splice(0)) this.send(data);
				link.opened();
			} catch (error) {
				link.fail(error);
			}
		};
		this.channel.onmessage = ({ data }) => {
			try {
				const { text, type } = decodeEvent(data);
				if (type === "output_audio_buffer.started") this.playing = true;
				else if (
					type === "output_audio_buffer.stopped" ||
					type === "output_audio_buffer.cleared"
				) {
					this.playing = false;
					if (this.drainId) this.drain(this.drainId);
				}
				link.send({ type: "data", data: text });
			} catch (error) {
				link.fail(error);
			}
		};
	}

	async offer(stream: MediaStream) {
		for (const track of stream.getAudioTracks())
			this.peer.addTrack(track, stream);
		const offer = await this.peer.createOffer();
		await this.peer.setLocalDescription(offer);
		if (!offer.sdp)
			throw new Error("The browser could not create a voice offer.");
		return offer.sdp;
	}

	answer(sdp: string) {
		this.openTimer = window.setTimeout(
			() => this.link.fail(new Error("OpenAI did not open the voice channel.")),
			15_000,
		);
		void this.peer
			.setRemoteDescription({ type: "answer", sdp })
			.catch(this.link.fail);
	}
	send(data: string) {
		if (this.channel.readyState === "connecting") this.pending.push(data);
		else this.channel.send(data);
	}
	drain(id: string) {
		if (this.playing) this.drainId = id;
		else {
			this.drainId = undefined;
			this.link.send({ type: "drained", id });
		}
	}
	silence(silenced: boolean) {
		this.speaker.muted = silenced;
	}
	resume() {
		if (this.speaker.srcObject)
			void this.speaker.play().then(
				() => this.link.paused(false),
				(error) => {
					if (error instanceof DOMException && error.name === "NotAllowedError")
						this.link.paused(true);
					else this.link.fail(error);
				},
			);
	}
	close() {
		if (this.closed) return;
		this.closed = true;
		window.clearTimeout(this.openTimer);
		this.speaker.pause();
		this.speaker.srcObject = null;
		this.channel.onopen = null;
		this.channel.onmessage = null;
		this.channel.onerror = null;
		this.channel.onclose = null;
		if (this.apiLive && this.channel.readyState === "open") this.finalize();
		else this.peer.close();
	}

	// The microphone has already stopped. Keep only signalling until final usage
	// is confirmed or the API's close deadline expires.
	private finalize() {
		const timer = window.setTimeout(() => this.peer.close(), 5000);
		const done = () => {
			window.clearTimeout(timer);
			this.peer.close();
		};
		this.channel.onclose = done;
		this.channel.onmessage = ({ data }) => {
			try {
				if (decodeEvent(data).type === "session.closed") done();
			} catch {
				done();
			}
		};
		try {
			this.channel.send(JSON.stringify({ type: "session.close" }));
		} catch {
			done();
		}
	}
}
