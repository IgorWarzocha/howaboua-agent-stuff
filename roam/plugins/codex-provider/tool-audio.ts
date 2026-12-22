import type { Provider } from "@earendil-works/pi-roam/v1";

type Transcript = Parameters<Provider["stream"]>[1];
type Clip = { contentIndex: number; audio_url: string };
const marker = "[Tool audio requires GPT-6.3 Astra via Howaboua Codex.]";
const maxEncoded = Math.ceil((50 * 1024 * 1024) / 3) * 4;

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clipsFrom(details: unknown) {
	if (!record(details) || !Array.isArray(details["codexAudio"])) return [];
	const clips: Clip[] = [];
	for (const item of details["codexAudio"]) {
		if (
			!record(item) ||
			item["type"] !== "input_audio" ||
			typeof item["contentIndex"] !== "number" ||
			typeof item["audio_url"] !== "string" ||
			item["audio_url"].length > maxEncoded ||
			(item["audio_url"].length - item["audio_url"].indexOf(",") - 1) % 4 !==
				0 ||
			!/^data:audio\/(?:wav|x-wav|mpeg|mp3|mp4|m4a|webm|ogg);base64,[a-z0-9+/]+={0,2}$/i.test(
				item["audio_url"],
			)
		)
			continue;
		clips.push({
			contentIndex: item["contentIndex"],
			audio_url: item["audio_url"],
		});
	}
	return clips;
}

// Stock Responses joins text, then appends images. Only re-interleave a matching,
// unmodified tool result: never restore text or images removed by a request hook.
export function projectToolAudio(
	payload: unknown,
	modelId: string,
	context: Transcript,
): unknown {
	if (
		!/(?:^|\/)gpt-6\.3-astra(?:$|[-@])/i.test(modelId) ||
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
	if (!messages.size) return payload;
	let remaining = maxEncoded;
	// A full history must not permanently starve the newest clips.
	let firstEviction = payload["input"].length;
	const input = payload["input"]
		.toReversed()
		.map((item: unknown, reverseIndex, items) => {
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
				if (b.text !== marker || !url)
					return { type: "input_text", text: b.text };
				if (url.length > remaining) {
					firstEviction = items.length - reverseIndex - 1;
					return {
						type: "input_text",
						text: "[Audio omitted: combined audio limit reached.]",
					};
				}
				remaining -= url.length;
				return { type: "input_audio", audio_url: url };
			});
			return { ...item, output };
		});
	input.reverse();
	// Reasoning after a dropped clip was generated against a different prefix.
	if (firstEviction === input.length) return { ...payload, input };
	return {
		...payload,
		input: input.filter(
			(item, index) =>
				index <= firstEviction || !record(item) || item["type"] !== "reasoning",
		),
	};
}
