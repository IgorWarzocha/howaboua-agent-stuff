import type { RealtimeVoiceEventDetails } from "./wire.ts";

export const MAX_CALLER_AUDIO_MS = 5 * 60_000;
const PCM_BYTES_PER_MS = 48; // mono PCM16 at 24 kHz

function timestamp(ms: number | undefined): ms is number {
	return ms !== undefined && Number.isSafeInteger(ms) && ms >= 0;
}

// The helper snapshots sent PCM when the delegation arrives, not when Pi
// eventually consumes it. Relative offsets avoid mixing server and host clocks.
// WebRTC transit makes the boundary approximate; never fill gaps with old audio.
export function callerAudioInterval(
	pcm: Buffer | undefined,
	offset: number | undefined,
	start: number | undefined,
	end = offset,
): Buffer | undefined {
	if (!pcm || !timestamp(offset) || !timestamp(start) || !timestamp(end))
		return;
	const from = Math.max(
		0,
		pcm.length -
			Math.min(MAX_CALLER_AUDIO_MS, offset - start) * PCM_BYTES_PER_MS,
	);
	const to = pcm.length - Math.max(0, offset - end) * PCM_BYTES_PER_MS;
	if (from >= to) return;
	const clip = pcm.subarray(from, to);
	return clip.some((byte) => byte !== 0) ? clip : undefined;
}

/** V3 normally delegates before turn.done. turn.created.end_ms is only the first fragment. */
export class CodexCallerAudio {
	private latest: RealtimeVoiceEventDetails | undefined;

	observe(event: RealtimeVoiceEventDetails): void {
		if (event.role !== "user") return;
		if (event.type === "turn.created") this.latest = event;
		else if (event.type === "turn.done" && this.latest?.turnId === event.turnId)
			this.latest = event;
	}

	select(event: RealtimeVoiceEventDetails, pcm?: Buffer): Buffer | undefined {
		const turn = this.latest;
		if (!turn || !event.turnId || event.turnId !== turn.turnId) return;
		return callerAudioInterval(
			pcm,
			event.offsetMs,
			turn.startMs,
			turn.type === "turn.done" ? turn.endMs : undefined,
		);
	}
}
