type Part = Record<string, unknown>;

const voiceMarker = /\[audio:([a-f0-9]{32})\]/g;

function record(value: unknown): value is Part {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Rewrites the text parts of user messages that may name a recording. */
export function replaceVoiceMarkers<T>(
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

/** Splits text around its recordings. Undefined: it names none. */
export function splitVoiceMarkers(
	text: string,
	clip: (id: string) => Part,
): Part[] | undefined {
	const parts: Part[] = [];
	let offset = 0;
	for (const match of text.matchAll(voiceMarker)) {
		if (offset < match.index)
			parts.push({ type: "input_text", text: text.slice(offset, match.index) });
		parts.push(clip(match[1]!));
		offset = match.index + match[0].length;
	}
	if (!offset) return undefined;
	if (offset < text.length)
		parts.push({ type: "input_text", text: text.slice(offset) });
	return parts;
}

export function omitVoiceMarkers(text: string): string {
	return text.replace(voiceMarker, "[Audio attachment omitted]");
}
