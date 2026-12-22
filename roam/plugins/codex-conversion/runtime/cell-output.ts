import type {
	ImageContent,
	TextContent,
} from "@earendil-works/pi-roam/v1/worker";
import { CellMedia, visibleText } from "../shared/psychoscript-runtime.ts";
export { visibleText };

type Block = ImageContent | TextContent;

export class CellOutput {
	#blocks: Block[] = [];
	#audio: { type: "input_audio"; audio_url: string; contentIndex: number }[] =
		[];
	readonly media = new CellMedia({
		text: (value) => this.text(value),
		image: ({ mimeType, data }) => {
			this.#blocks.push({ type: "image", mimeType, data });
		},
		audio: (url) => {
			this.#audio.push({
				type: "input_audio",
				audio_url: url,
				contentIndex: this.#blocks.length,
			});
			this.#blocks.push({
				type: "text",
				text: "[Tool audio requires GPT-6.3 Astra via Howaboua Codex.]",
			});
		},
	});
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
