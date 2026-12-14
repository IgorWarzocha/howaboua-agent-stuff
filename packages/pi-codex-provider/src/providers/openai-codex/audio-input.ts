import {
	AUDIO_BUDGET_OMITTED_PLACEHOLDER,
	AUDIO_PROCESSING_ERROR_PLACEHOLDER,
	MAX_HYDRATED_AUDIO_BYTES,
	UNSUPPORTED_AUDIO_INPUT_PLACEHOLDER,
	estimateHydratedAudioBytes,
	isResponsesInputAudioItem,
	prepareInlineAudioDataUrl,
	type ResponsesInputAudioItem,
} from "@howaboua/pi-codex-wire/audio";

type WireItem = Record<string, unknown>;
type AudioPart = ResponsesInputAudioItem | { type: "input_text"; text: string };
export interface DeferredAudio {
	hydratedBytes: number;
	load(): AudioPart;
}
interface AudioSlot {
	itemIndex: number;
	partIndex: number;
	part: WireItem;
	required: boolean;
}

function isRecord(value: unknown): value is WireItem {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isToolOutput(item: WireItem): boolean {
	return (
		item["type"] === "function_call_output" ||
		item["type"] === "custom_tool_call_output"
	);
}

function contentPartsForItem(item: WireItem): unknown[] | undefined {
	if (isToolOutput(item)) {
		const output = item["output"];
		if (Array.isArray(output)) return output;
		if (isRecord(output) && Array.isArray(output["content"]))
			return output["content"];
	} else if (
		(item["type"] === "message" ||
			item["role"] === "user" ||
			item["role"] === "developer" ||
			item["role"] === "system") &&
		Array.isArray(item["content"])
	) {
		return item["content"];
	}
	return undefined;
}

// Pi has no history_sequence. A call proves earlier tool results were sampled,
// but not that this turn's uploads can be dropped. Only a completed answer or
// checkpoint ends their reservation. Walk newest-first, counting occurrences.
function audioSlots(input: readonly unknown[]): AudioSlot[] {
	const slots: AudioSlot[] = [];
	let sampled = false;
	let historical = false;
	let inToolStep = false;
	for (let itemIndex = input.length - 1; itemIndex >= 0; itemIndex--) {
		const item = input[itemIndex];
		if (!isRecord(item)) continue;
		const type = item["type"];
		if (type === "compaction" || type === "compaction_summary") {
			sampled = historical = true;
		} else if (type === "function_call" || type === "custom_tool_call") {
			sampled = inToolStep = true;
		} else if (item["role"] === "assistant") {
			sampled = true;
			if (item["phase"] === "final_answer" || (!item["phase"] && !inToolStep))
				historical = true;
		} else if (item["role"] === "user" || isToolOutput(item)) {
			inToolStep = false;
		}
		const parts = contentPartsForItem(item);
		if (!parts) continue;
		for (let partIndex = parts.length - 1; partIndex >= 0; partIndex--) {
			const part = parts[partIndex];
			if (!isRecord(part) || part["type"] !== "input_audio") continue;
			slots.push({
				itemIndex,
				partIndex,
				part,
				required: isToolOutput(item) ? !sampled : !historical,
			});
		}
	}
	return slots;
}

// Newest first, like the retry selector. Required uploads are never evicted.
export function userAudioSlots(input: readonly unknown[]) {
	return audioSlots(input).filter(({ itemIndex }) => {
		const item = input[itemIndex];
		return isRecord(item) && item["role"] === "user";
	});
}

function preparePart(
	part: WireItem,
	supportsAudio: boolean,
): { replacement?: AudioPart; hydratedBytes?: number } {
	if (!supportsAudio)
		return {
			replacement: {
				type: "input_text",
				text: UNSUPPORTED_AUDIO_INPUT_PLACEHOLDER,
			},
		};
	if (
		!isResponsesInputAudioItem(part) ||
		("file_id" in part && !part.file_id?.trim())
	) {
		return {
			replacement: {
				type: "input_text",
				text: AUDIO_PROCESSING_ERROR_PLACEHOLDER,
			},
		};
	}
	if ("file_id" in part) {
		const hydratedBytes = estimateHydratedAudioBytes(undefined);
		return Object.keys(part).length === 2
			? { hydratedBytes }
			: {
					hydratedBytes,
					replacement: { type: "input_audio", file_id: part.file_id },
				};
	}
	const prepared = prepareInlineAudioDataUrl(part.audio_url, part.format);
	if (!prepared.ok)
		return { replacement: { type: "input_text", text: prepared.placeholder } };
	const { hydratedBytes, audioUrl, format } = prepared;
	if (
		part.audio_url === audioUrl &&
		part.format === format &&
		Object.keys(part).length === (format ? 3 : 2)
	) {
		return { hydratedBytes };
	}
	return {
		hydratedBytes,
		replacement: {
			type: "input_audio",
			audio_url: audioUrl,
			...(format ? { format } : {}),
		},
	};
}

type AudioEdits = Map<number, Map<number, AudioPart | null>>;

function edit(
	edits: AudioEdits,
	slot: AudioSlot,
	replacement: AudioPart | null,
) {
	let item = edits.get(slot.itemIndex);
	if (!item) {
		item = new Map();
		edits.set(slot.itemIndex, item);
	}
	item.set(slot.partIndex, replacement);
}

function editItem(
	item: WireItem,
	edits: Map<number, AudioPart | null>,
): WireItem | undefined {
	const parts = contentPartsForItem(item);
	if (!parts) return item;
	const tool = isToolOutput(item);
	const content: unknown[] = [];
	for (const [index, part] of parts.entries()) {
		const replacement = edits.get(index);
		if (replacement === null) continue;
		// Codex wraps uploads in separate harness labels. Remove only labels
		// immediately adjacent to an evicted clip, never arbitrary captions.
		if (!tool && isRecord(part) && part["type"] === "input_text") {
			const text = part["text"];
			if (edits.get(index - 1) === null && text === "</audio>") continue;
			if (
				edits.get(index + 1) === null &&
				typeof text === "string" &&
				(text === "<audio>" ||
					(text.startsWith("<audio name=") && text.endsWith(">")))
			)
				continue;
		}
		content.push(replacement ?? part);
	}
	if (!tool) {
		if (content.length === 0) return undefined;
		const { encrypted_content: _encrypted, ...rest } = item;
		return { ...rest, content };
	}
	if (content.length === 0)
		content.push({
			type: "input_text",
			text: AUDIO_BUDGET_OMITTED_PLACEHOLDER,
		});
	const output = item["output"];
	return {
		...item,
		output: isRecord(output) ? { ...output, content } : content,
	};
}

function applyEdits<T>(
	input: readonly T[],
	edits: AudioEdits,
	firstEviction: number,
): T[] {
	if (!edits.size) return input as T[];
	const result: T[] = [];
	for (const [index, item] of input.entries()) {
		// Encrypted reasoning after an eviction was produced from a different prefix.
		if (index > firstEviction && isRecord(item) && item["type"] === "reasoning")
			continue;
		const changes = edits.get(index);
		if (changes && isRecord(item)) {
			const next = editItem(item, changes);
			if (next) result.push(next as T);
		} else result.push(item);
	}
	return result;
}

// Replaying a completed checkpoint is an ordinary turn. Only the trigger
// requests a new checkpoint, including on a combined-limit retry.
function audioRequestKind(input: readonly unknown[]) {
	const last = input.at(-1);
	return isRecord(last) && last["type"] === "compaction_trigger"
		? "compaction"
		: "response";
}

export function prepareRequestAudioInput<T>(
	input: readonly T[],
	supportsAudio: boolean,
	kind: "response" | "compaction" = audioRequestKind(input),
	deferred?: WeakMap<WireItem, DeferredAudio>,
): T[] {
	const slots = audioSlots(input);
	if (!slots.length) return input as T[];
	// Generation favours recency. V2 keeps the longest unchanged prefix:
	// spend the historical budget oldest-first, without backfilling the tail.
	if (kind === "compaction") slots.reverse();
	const edits: AudioEdits = new Map();
	let firstEviction = input.length;
	let remaining = MAX_HYDRATED_AUDIO_BYTES;
	// Keep all required clips together even if conservative duration estimates
	// exceed the cap. Responses gets the final say on that batch or a lone clip.
	for (const reserve of [true, false]) {
		for (const slot of slots) {
			if (slot.required !== reserve) continue;
			const lazy = deferred?.get(slot.part);
			const { replacement, hydratedBytes } = lazy
				? { replacement: undefined, hydratedBytes: lazy.hydratedBytes }
				: preparePart(slot.part, supportsAudio);
			if (replacement) edit(edits, slot, replacement);
			if (hydratedBytes === undefined) continue;
			if (
				reserve ||
				remaining === MAX_HYDRATED_AUDIO_BYTES ||
				hydratedBytes <= remaining
			) {
				remaining = Math.max(0, remaining - hydratedBytes);
				if (lazy) edit(edits, slot, lazy.load());
			} else {
				edit(edits, slot, null);
				firstEviction = Math.min(firstEviction, slot.itemIndex);
				if (kind === "compaction") remaining = 0;
			}
		}
	}
	return applyEdits(input, edits, firstEviction);
}

export function hasMultipleAudioClips(input: readonly unknown[]): boolean {
	return audioSlots(input).length >= 2;
}

/** On an aggregate rejection, advance the exact submitted prompt by one historical occurrence. */
export function retryRequestAudioInput<T>(
	input: readonly T[],
): T[] | undefined {
	const slots = audioSlots(input);
	if (slots.length < 2) return undefined;
	const evicted =
		audioRequestKind(input) === "compaction"
			? slots.find((slot) => !slot.required)
			: slots.findLast((slot) => !slot.required);
	if (!evicted) return undefined;
	const edits: AudioEdits = new Map();
	edit(edits, evicted, null);
	return applyEdits(input, edits, evicted.itemIndex);
}
