import { toolAudioFromDetails } from "../shared/codex-audio/tool-details.ts";
import { isAstraAudioModel } from "../shared/codex-audio/inline-audio.ts";
import { prepareRequestAudioInput } from "../shared/codex-transport.js";
import type { Provider } from "@earendil-works/pi-roam/v1";

type Transcript = Parameters<Provider["stream"]>[1];
type Clip = { contentIndex: number; audio_url: string };
// The second is in conversations saved before the wording changed.
const markers = new Set([
	"[Audio you can’t hear on this model.]",
	"[Tool audio requires GPT-6.3 Astra via Howaboua Codex.]",
]);
function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clipsFrom(details: unknown) {
	const clips: Clip[] = [];
	for (const item of toolAudioFromDetails(details)) {
		if (
			!("audio_url" in item) ||
			item.format ||
			item.contentIndex === undefined
		)
			continue;
		clips.push({ contentIndex: item.contentIndex, audio_url: item.audio_url });
	}
	return clips;
}

// Pi inserts clips before contentIndex. Roam replaces a marker there instead,
// so defer cell audio until after request hooks on both Responses routes.
export function deferCellAudio(context: Transcript): Transcript {
	const messages = context.messages.map((message) => {
		if (
			message.role !== "toolResult" ||
			(message.toolName !== "exec" && message.toolName !== "wait") ||
			!record(message.details) ||
			!Array.isArray(message.details["codexAudio"])
		)
			return message;
		const { codexAudio: _, ...details } = message.details;
		return { ...message, details };
	});
	return { ...context, messages };
}

/** A user message that already carries audio, which counts towards the same limit. */
function namesRecording(item: unknown) {
	return (
		record(item) &&
		item["role"] === "user" &&
		Array.isArray(item["content"]) &&
		item["content"].some(
			(part: unknown) => record(part) && part["type"] === "input_audio",
		)
	);
}

// Stock Responses joins text, then appends images. Only re-interleave a matching,
// unmodified tool result: never restore text or images removed by a request hook.
export function projectToolAudio(
	payload: unknown,
	modelId: string,
	context: Transcript,
): unknown {
	if (
		!isAstraAudioModel(modelId) ||
		!record(payload) ||
		!Array.isArray(payload["input"])
	)
		return payload;
	const messages = new Map<
		string,
		{
			content: readonly ({ type: "text"; text: string } | { type: "image" })[];
			clips: Clip[];
		}
	>();
	for (const m of context.messages) {
		if (
			m.role !== "toolResult" ||
			(m.toolName !== "exec" && m.toolName !== "wait")
		)
			continue;
		const clips = clipsFrom(m.details);
		if (clips.length)
			messages.set(m.toolCallId.split("|")[0]!, { content: m.content, clips });
	}
	if (!messages.size)
		return payload["input"].some(namesRecording)
			? { ...payload, input: prepareRequestAudioInput(payload["input"], true) }
			: payload;
	const input = payload["input"].map((item: unknown) => {
		if (
			!record(item) ||
			(item["type"] !== "function_call_output" &&
				item["type"] !== "custom_tool_call_output") ||
			typeof item["call_id"] !== "string"
		)
			return item;
		const result = messages.get(item["call_id"]);
		if (!result) return item;
		const parts: unknown[] = Array.isArray(item["output"])
			? item["output"]
			: [{ type: "input_text", text: item["output"] }];
		const [first, ...images] = parts;
		const { content, clips } = result;
		if (
			!record(first) ||
			first["type"] !== "input_text" ||
			first["text"] !==
				content
					.filter((b) => b.type === "text")
					.map((b) => b.text)
					.join("\n") ||
			images.length !== content.filter((b) => b.type === "image").length ||
			images.some((i) => !record(i) || i["type"] !== "input_image")
		)
			return item;
		const slots = new Map(clips.map((c) => [c.contentIndex, c.audio_url]));
		let image = 0;
		const output = content.map((b, index) => {
			if (b.type === "image") return images[image++];
			const url = slots.get(index);
			if (!markers.has(b.text) || !url)
				return { type: "input_text", text: b.text };
			return { type: "input_audio", audio_url: url };
		});
		return { ...item, output };
	});
	return { ...payload, input: prepareRequestAudioInput(input, true) };
}
