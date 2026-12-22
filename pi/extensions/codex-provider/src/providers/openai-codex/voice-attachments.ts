import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
	MAX_PROMPT_AUDIO_INPUT_BYTES,
	UNSUPPORTED_AUDIO_INPUT_PLACEHOLDER,
	supportsAudioInput,
} from "@howaboua/pi-codex-wire/audio";
import {
	prepareRequestAudioInput,
	userAudioSlots,
	type DeferredAudio,
} from "../../shared/transport/openai-codex/audio-input.ts";
import { isCodexTransportModel } from "../../shared/transport/model-identity.ts";

type Model = ExtensionContext["model"];
type Part = Record<string, unknown>;

export function supportsVoiceAttachments(model: Model): boolean {
	return (
		isCodexTransportModel(model) &&
		typeof model.id === "string" &&
		model.id.split("/").at(-1)?.toLowerCase() === "gpt-6.3-astra"
	);
}

function record(value: unknown): value is Part {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

const unavailable = {
	type: "input_text",
	text: "[Audio attachment expired or unavailable]",
} as const;

function voiceClip(
	pi: ExtensionAPI,
	id: string,
	tokens: WeakMap<object, string>,
): DeferredAudio | undefined {
	let size: number | undefined;
	pi.events.emit("pi-voice:native-audio:v1", {
		id,
		sizeOnly: true,
		accept(bytes: unknown) {
			if (typeof bytes === "number" && Number.isSafeInteger(bytes))
				size = bytes;
		},
	});
	// Voice stores a fixed 44-byte WAV header followed by 24 kHz mono PCM16,
	// already at the Responses hydration rate.
	if (!size || size <= 44 || size > MAX_PROMPT_AUDIO_INPUT_BYTES || size % 2)
		return;
	let loaded: ReturnType<DeferredAudio["load"]> | undefined;
	return {
		hydratedBytes: size - 44,
		load() {
			if (loaded) return loaded;
			pi.events.emit("pi-voice:native-audio:v1", {
				id,
				accept(wav: unknown) {
					if (!Buffer.isBuffer(wav) || wav.length !== size) return;
					loaded = {
						type: "input_audio",
						audio_url: `data:audio/wav;base64,${wav.toString("base64")}`,
					};
					tokens.set(loaded, `[audio:${id}]`);
				},
			});
			return (loaded ??= unavailable);
		},
	};
}

const voiceMarker = /\[audio:([a-f0-9]{32})\]/g;

function replaceVoiceMarkers<T>(
	input: T[],
	split: (text: string) => Part[] | undefined,
): T[] {
	let projected = input;
	for (const [index, item] of input.entries()) {
		if (!record(item) || item["role"] !== "user") continue;
		const content = item["content"];
		if (!Array.isArray(content)) continue;
		let next: unknown[] | undefined;
		for (const [i, part] of content.entries()) {
			const replacement =
				record(part) &&
				part["type"] === "input_text" &&
				typeof part["text"] === "string" &&
				part["text"].includes("[audio:")
					? split(part["text"])
					: undefined;
			if (replacement) {
				next ??= content.slice(0, i);
				for (const block of replacement) next.push(block);
			} else next?.push(part);
		}
		if (!next) continue;
		if (projected === input) projected = input.slice();
		projected[index] = { ...item, content: next };
	}
	return projected;
}

export function omitSummaryVoiceAttachments<T>(input: T[]): T[] {
	return replaceVoiceMarkers(input, (text) => {
		const omitted = text.replace(voiceMarker, "[Audio attachment omitted]");
		return omitted === text
			? undefined
			: [{ type: "input_text", text: omitted }];
	});
}

// Project only after historical replay has matched Pi's token-bearing text.
// V2 retains real user messages, so reverse the projection before saving them.
export function projectVoiceAttachments<T>(
	pi: ExtensionAPI,
	model: Model,
	input: T[],
	requestModel = model?.id,
) {
	const supported =
		supportsVoiceAttachments(model) && requestModel === model?.id;
	const clips = new Map<string, DeferredAudio | undefined>();
	const tokens = new WeakMap<object, string>();
	const deferred = new WeakMap<Part, DeferredAudio>();
	function split(text: string): Part[] | undefined {
		const parts: Part[] = [];
		let offset = 0;
		for (const match of text.matchAll(voiceMarker)) {
			const id = match[1]!;
			if (offset < match.index)
				parts.push({
					type: "input_text",
					text: text.slice(offset, match.index),
				});
			if (supported && !clips.has(id)) clips.set(id, voiceClip(pi, id, tokens));
			const clip = clips.get(id);
			if (clip) {
				const part = { type: "input_audio" };
				deferred.set(part, clip);
				parts.push(part);
			} else {
				parts.push(
					supported
						? unavailable
						: {
								type: "input_text",
								text: UNSUPPORTED_AUDIO_INPUT_PLACEHOLDER,
							},
				);
			}
			offset = match.index + match[0].length;
		}
		if (!offset) return undefined;
		if (offset < text.length)
			parts.push({ type: "input_text", text: text.slice(offset) });
		return parts;
	}
	const projected = replaceVoiceMarkers(input, split);
	let admitted: T[] = [];
	return {
		prepare(kind?: "response" | "compaction") {
			admitted = prepareRequestAudioInput(
				projected,
				supportsAudioInput(model),
				kind,
				deferred,
			);
			return admitted;
		},
		restoreWindow(
			window: Part[],
			prompt: readonly unknown[],
			retained: readonly unknown[],
		) {
			if (!clips.size) return;
			// Match occurrences, not WAV bytes. Sampling retries drop the oldest
			// historical clips; V2 retries drop the newest historical clips. The
			// retained message window then takes a suffix of the survivors.
			const promptCount = userAudioSlots(prompt).length;
			const removed = promptCount - userAudioSlots(retained).length;
			const source = userAudioSlots(admitted).slice(0, promptCount);
			if (removed > 0) {
				const first = source.findIndex((slot) => !slot.required);
				if (first < 0 || first + removed > source.length)
					throw new Error("Audio attachment count changed during compaction");
				source.splice(first, removed);
			}
			for (const [i, slot] of userAudioSlots(window).entries()) {
				const original = source[i]?.part;
				if (!original || original["audio_url"] !== slot.part["audio_url"])
					throw new Error("Audio attachment order changed during compaction");
				const token = tokens.get(original);
				const content = window[slot.itemIndex]?.["content"];
				if (token && Array.isArray(content))
					content[slot.partIndex] = { type: "input_text", text: token };
			}
		},
	};
}
