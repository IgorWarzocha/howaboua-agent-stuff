import { createHash } from "node:crypto";
import { isAstraAudioModel } from "../shared/codex-audio/inline-audio.ts";
import {
	MAX_PROMPT_AUDIO_INPUT_BYTES,
	type RecordingSource,
} from "../shared/roam-recordings/recordings.ts";
import {
	replaceVoiceMarkers,
	splitVoiceMarkers,
} from "../shared/voice-markers.ts";

const MAX_REMEMBERED = 1000;
const digest = (url: string) => createHash("sha256").update(url).digest("hex");
const note = (text: string) => ({ type: "input_text", text });

function record(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

export function recordingInput(sources: () => readonly RecordingSource[]) {
	/** Which recording each sent audio was, so a checkpoint can keep its marker. */
	const sent = new Map<string, string>();
	function clip(id: string) {
		for (const read of sources()) {
			const wav = read(id);
			if (!wav || wav.length > MAX_PROMPT_AUDIO_INPUT_BYTES) continue;
			const audio_url = "data:audio/wav;base64," + wav.toString("base64");
			const key = digest(audio_url);
			sent.delete(key);
			sent.set(key, id);
			const oldest = sent.keys().next();
			if (sent.size > MAX_REMEMBERED && !oldest.done) sent.delete(oldest.value);
			return { type: "input_audio", audio_url };
		}
		return note("[Recording expired or unavailable]");
	}
	return {
		/** Puts recordings into a request in place of their markers. */
		project(payload: unknown, modelId: string): unknown {
			if (!record(payload) || !Array.isArray(payload["input"])) return payload;
			const heard = isAstraAudioModel(modelId);
			const input = replaceVoiceMarkers(payload["input"], (text) =>
				splitVoiceMarkers(text, (id) =>
					heard ? clip(id) : note("[Recording: this model can’t hear audio]"),
				),
			);
			return input === payload["input"] ? payload : { ...payload, input };
		},
		/** A checkpoint keeps the marker, never the audio. */
		restore<T extends Record<string, unknown>>(window: T[]): T[] {
			return window.map((item) => {
				const content = item["content"];
				if (!Array.isArray(content)) return item;
				return {
					...item,
					content: content.map((part: unknown) => {
						if (
							!record(part) ||
							part["type"] !== "input_audio" ||
							typeof part["audio_url"] !== "string"
						)
							return part;
						const id = sent.get(digest(part["audio_url"]));
						return id ? note("[audio:" + id + "]") : part;
					}),
				};
			});
		},
	};
}
