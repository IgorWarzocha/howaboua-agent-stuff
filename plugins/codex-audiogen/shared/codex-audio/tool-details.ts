export interface InlinePcmAudioFormat {
	type: "audio/pcm";
	sample_rate: number;
}

export type ResponsesInputAudioItem =
	| {
			type: "input_audio";
			audio_url: string;
			format?: InlinePcmAudioFormat | undefined;
	  }
	| {
			type: "input_audio";
			file_id: string;
	  };

export type CodexToolAudioItem = ResponsesInputAudioItem & {
	/** Number of Pi content blocks preceding this clip. Absent means append. */
	contentIndex?: number | undefined;
	durationSeconds?: number | undefined;
	label?: string | undefined;
};

export function isValidInlinePcmFormat(
	value: unknown,
): value is InlinePcmAudioFormat {
	if (!isRecord(value) || value["type"] !== "audio/pcm") return false;
	const rate = value["sample_rate"];
	return (
		typeof rate === "number" &&
		Number.isInteger(rate) &&
		rate >= 8_000 &&
		rate <= 48_000 &&
		Object.keys(value).length === 2
	);
}

export function toResponsesInputAudioItem(
	item: CodexToolAudioItem,
): ResponsesInputAudioItem {
	if ("file_id" in item) {
		return { type: "input_audio", file_id: item.file_id };
	}
	return {
		type: "input_audio",
		audio_url: item.audio_url,
		...(item.format ? { format: item.format } : {}),
	};
}

export function toolAudioFromDetails(details: unknown): CodexToolAudioItem[] {
	if (!isRecord(details)) return [];
	const raw = details["codexAudio"];
	if (!Array.isArray(raw)) return [];
	const items: CodexToolAudioItem[] = [];
	for (const entry of raw) {
		const parsed = parseCodexToolAudioItem(entry);
		if (parsed) items.push(parsed);
	}
	return items;
}

export function withToolAudioDetails<T extends Record<string, unknown>>(
	details: T,
	items: readonly CodexToolAudioItem[],
): T & { codexAudio?: CodexToolAudioItem[] | undefined } {
	if (items.length === 0) return details;
	return { ...details, codexAudio: [...items] };
}

/** Merge by original Pi block index, keeping clips in arrival order within a slot. */
export function orderedToolBlocks<T>(
	content: readonly T[],
	clips: readonly CodexToolAudioItem[],
): (T | CodexToolAudioItem)[] {
	const slots = new Map<number, CodexToolAudioItem[]>();
	for (const clip of clips) {
		const index = Math.min(clip.contentIndex ?? content.length, content.length);
		const slot = slots.get(index);
		if (slot) slot.push(clip);
		else slots.set(index, [clip]);
	}
	const blocks: (T | CodexToolAudioItem)[] = [];
	for (const [index, block] of content.entries()) {
		const slot = slots.get(index);
		if (slot) blocks.push(...slot);
		blocks.push(block);
	}
	return blocks.concat(slots.get(content.length) ?? []);
}

export function isResponsesInputAudioItem(
	value: unknown,
): value is ResponsesInputAudioItem {
	if (!isRecord(value) || value["type"] !== "input_audio") return false;
	if (typeof value["file_id"] === "string" && value["file_id"].length > 0)
		return value["audio_url"] === undefined && value["format"] === undefined;
	if (typeof value["audio_url"] === "string" && value["audio_url"].length > 0) {
		return (
			value["file_id"] === undefined &&
			(value["format"] === undefined || isValidInlinePcmFormat(value["format"]))
		);
	}
	return false;
}

function parseCodexToolAudioItem(
	value: unknown,
): CodexToolAudioItem | undefined {
	if (!isResponsesInputAudioItem(value)) return undefined;
	const { contentIndex, durationSeconds, label }: Record<string, unknown> =
		value;
	return {
		...toResponsesInputAudioItem(value),
		...(typeof contentIndex === "number" &&
		Number.isSafeInteger(contentIndex) &&
		contentIndex >= 0
			? { contentIndex }
			: {}),
		...(typeof durationSeconds === "number" &&
		Number.isFinite(durationSeconds) &&
		durationSeconds > 0
			? { durationSeconds }
			: {}),
		...(typeof label === "string" && label.trim() ? { label } : {}),
	};
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
