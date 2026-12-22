import type {
	ImageContent,
	TextContent,
} from "@earendil-works/pi-roam/v1/worker";
import { Host } from "psychoscript";

type Block = ImageContent | TextContent;
function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function visibleText(value: string) {
	return value.replace(
		/data:(image|audio)\/[a-z0-9.+-]+;base64,[a-z0-9+/]+=*/gi,
		"[$1 data omitted; emit media separately]",
	);
}

// Only walk the plain records and lists that inspect will expand.
export function printable(value: unknown, depth = 4): unknown {
	if (depth < 0) return value;
	if (Array.isArray(value))
		return value.map((v, i) => (i < 50 ? printable(v, depth - 1) : v));
	if (!record(value) || Object.getPrototypeOf(value) !== Object.prototype)
		return value;
	const media = value["type"] === "image" || value["type"] === "audio";
	return Object.fromEntries(
		Object.entries(value).map(([key, item]) => [
			key,
			media && key === "data" ? "[media omitted]" : printable(item, depth - 1),
		]),
	);
}

function mediaUrl(value: unknown, kind: "audio" | "image") {
	const item = record(value) ? value : {};
	if (typeof value === "string") return value;
	const url = item[kind + "_url"];
	if (typeof url === "string") return url;
	if (item["type"] !== kind || typeof item["data"] !== "string") return "";
	if (/^data:/i.test(item["data"])) return item["data"];
	const mime = item["mimeType"] ?? item["mime_type"];
	return typeof mime === "string"
		? "data:" + mime + ";base64," + item["data"]
		: "";
}

function imageBlock(value: unknown, detail?: unknown): ImageContent {
	const item = record(value) ? value : {};
	const meta = record(item["_meta"]) ? item["_meta"] : {};
	const level = detail ?? item["detail"] ?? meta["codex/imageDetail"];
	if (
		level !== undefined &&
		!["auto", "low", "high", "original"].some((d) => d === level)
	)
		throw Host.fail("TypeError", "Invalid image detail");
	const url = mediaUrl(value, "image");
	const match =
		/^data:(image\/(?:png|jpeg|gif|webp));base64,([a-z0-9+/]+={0,2})$/i.exec(
			url,
		);
	if (!match || match[2]!.length % 4 !== 0)
		throw Host.fail(
			"TypeError",
			"image expects a base64 image data URI, {image_url}, or an image block with data and mimeType",
		);
	return { type: "image", mimeType: match[1]!.toLowerCase(), data: match[2]! };
}

export class CellOutput {
	#blocks: Block[] = [];
	#audio: { type: "input_audio"; audio_url: string; contentIndex: number }[] =
		[];
	#audioRemaining = 62 * 1024 * 1024;
	#remaining = 32 * 1024 * 1024;
	#mediaRemaining = 128;
	#reserveMedia() {
		if (!this.#mediaRemaining)
			throw Host.fail("RangeError", "A cell can emit at most 128 media blocks");
		this.#mediaRemaining--;
	}
	text(value: string) {
		const last = this.#blocks.at(-1);
		const text = visibleText(value);
		if (
			last?.type === "text" &&
			this.#audio.at(-1)?.contentIndex !== this.#blocks.length - 1
		) {
			last.text += "\n" + text;
		} else this.#blocks.push({ type: "text", text });
	}
	image(value: unknown, detail?: unknown) {
		const block = imageBlock(value, detail);
		if (
			block.data.length > 4.5 * 1024 * 1024 ||
			block.data.length > this.#remaining
		)
			throw Host.fail(
				"RangeError",
				"Cell image limit reached; use a smaller image or video window",
			);
		this.#reserveMedia();
		this.#remaining -= block.data.length;
		this.#blocks.push(block);
	}
	audio(value: unknown) {
		const url = mediaUrl(value, "audio");
		if (
			(url.length - url.indexOf(",") - 1) % 4 !== 0 ||
			!/^data:audio\/(?:wav|x-wav|mpeg|mp3|mp4|m4a|webm|ogg);base64,[a-z0-9+/]+={0,2}$/i.test(
				url,
			)
		)
			throw Host.fail(
				"TypeError",
				"audio expects a base64 audio data URI, {audio_url}, or an audio block with data and mimeType",
			);
		if (url.length > this.#audioRemaining)
			throw Host.fail(
				"RangeError",
				"Cell audio limit reached; use a shorter clip",
			);
		this.#reserveMedia();
		this.#audioRemaining -= url.length;
		this.#audio.push({
			type: "input_audio",
			audio_url: url,
			contentIndex: this.#blocks.length,
		});
		this.#blocks.push({
			type: "text",
			text: "[Tool audio requires GPT-6.3 Astra via Howaboua Codex.]",
		});
	}
	content(value: unknown) {
		if (typeof value === "string") return this.text(value);
		for (const block of Array.isArray(value) ? value : [value]) {
			if (record(block)) {
				if (block["type"] === "text" && typeof block["text"] === "string") {
					if (
						record(block["_meta"]) &&
						block["_meta"]["codex/encryptedContent"] === true
					)
						throw Host.fail("TypeError", "Encrypted text cannot be displayed");
					this.text(block["text"]);
					continue;
				}
				if (block["type"] === "image") {
					this.image(block);
					continue;
				}
				if (block["type"] === "audio") {
					this.audio(block);
					continue;
				}
				if (block["type"] === "resource" || block["type"] === "resource_link") {
					this.text(JSON.stringify(printable(block)));
					continue;
				}
			}
			throw Host.fail(
				"TypeError",
				"content expects a string, a typed content block or an array of blocks",
			);
		}
	}
	get hasText() {
		return this.#blocks.some(
			(block) => block.type === "text" && block.text.length > 0,
		);
	}
	take(allowAudio: boolean, suffix?: string) {
		if (suffix) this.text(suffix);
		const output = this.#blocks;
		this.#blocks = [];
		const text = output
			.filter((b) => b.type === "text")
			.map((b) => b.text)
			.join("\n");
		if (!output.length) output.push({ type: "text", text: "OK" });
		const clips = this.#audio;
		this.#audio = [];
		return {
			output,
			text: text || "OK",
			codexAudio: allowAudio && clips.length ? clips : undefined,
		};
	}
}

export function outputGlobals(
	current: (key: string) => CellOutput | undefined,
) {
	return {
		image: Host.fn(([value, detail], call) =>
			current(call.key)?.image(value, detail),
		),
		audio: Host.fn(([value], call) => current(call.key)?.audio(value)),
		content: Host.fn(([value], call) => current(call.key)?.content(value)),
		generatedImage: Host.fn(([value, detail], call) => {
			const hint = record(value) ? value["output_hint"] : undefined;
			if (hint !== undefined && typeof hint !== "string")
				throw Host.fail(
					"TypeError",
					"generatedImage expects an optional string output_hint",
				);
			current(call.key)?.image(value, detail);
			if (hint !== undefined) current(call.key)?.text(hint);
		}),
	};
}
