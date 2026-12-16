export const PREVIEW_CHARS = 400;
export const BROWSE_PAGE_LIMIT = 20;

export interface PostRecord {
	message_id: string;
	channel_name: string;
	author: string;
	thread_id: string;
	created_at: string;
	text: string;
}

export const POST_COLUMNS =
	"id AS message_id,channel AS channel_name,author,root AS thread_id,created_at,text";

export function metadata({ text: _text, ...value }: PostRecord) {
	return value;
}

function slicePrefixCodePoints(
	text: string,
	maxChars: number,
): { prefix: string; totalChars: number } {
	const limit = Math.max(0, maxChars);
	let totalChars = 0;
	let cut = -1;
	for (let i = 0; i < text.length; i++) {
		if (totalChars === limit) cut = i;
		const code = text.charCodeAt(i);
		if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
			const next = text.charCodeAt(i + 1);
			if (next >= 0xdc00 && next <= 0xdfff) i++;
		}
		totalChars++;
	}
	return {
		prefix: cut < 0 ? text : text.slice(0, cut),
		totalChars,
	};
}

export function countCodePoints(text: string): number {
	let count = text.length;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
			const next = text.charCodeAt(i + 1);
			if (next >= 0xdc00 && next <= 0xdfff) {
				count--;
				i++;
			}
		}
	}
	return count;
}

/** Required by Pi NoticeSchema (`truncated` is always present). */
export function preview(post: PostRecord, chars: number) {
	const { prefix, totalChars } = slicePrefixCodePoints(post.text, chars);
	return {
		...metadata(post),
		text_preview: prefix,
		n_chars: totalChars,
		truncated: totalChars > chars,
	};
}

export function compactPreview(
	post: PostRecord,
	chars: number,
	omit?: readonly ("channel_name" | "thread_id")[],
) {
	const { prefix, totalChars } = slicePrefixCodePoints(post.text, chars);
	const base = metadata(post);
	return {
		message_id: base.message_id,
		...(omit?.includes("channel_name")
			? {}
			: { channel_name: base.channel_name }),
		author: base.author,
		...(omit?.includes("thread_id") ? {} : { thread_id: base.thread_id }),
		created_at: base.created_at,
		text_preview: prefix,
		n_chars: totalChars,
		...(totalChars > chars ? { truncated: true } : {}),
	};
}

export function fullPost(
	post: PostRecord,
	omit?: readonly ("channel_name" | "thread_id")[],
) {
	return {
		message_id: post.message_id,
		...(omit?.includes("channel_name")
			? {}
			: { channel_name: post.channel_name }),
		author: post.author,
		...(omit?.includes("thread_id") ? {} : { thread_id: post.thread_id }),
		created_at: post.created_at,
		text: post.text,
	};
}

export function encodeCursor(payload: Record<string, unknown>): string {
	return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

export function decodeCursor(
	cursor: string | undefined,
): Record<string, unknown> | undefined {
	if (cursor === undefined) return undefined;
	try {
		const bytes = Buffer.from(cursor, "base64url");
		if (!cursor || bytes.toString("base64url") !== cursor)
			throw new Error("Invalid cursor");
		const parsed: unknown = JSON.parse(bytes.toString("utf8"));
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
			throw new Error("Invalid cursor");
		return parsed as Record<string, unknown>;
	} catch {
		throw new Error("Invalid cursor");
	}
}

export function readCursorInt(
	cursor: Record<string, unknown> | undefined,
	key: string,
	min = 0,
): number | undefined {
	if (!cursor || !(key in cursor) || cursor[key] === undefined)
		return undefined;
	const value = cursor[key];
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min)
		throw new Error("Invalid cursor");
	return value;
}

export function assertCursorKeys(
	cursor: Record<string, unknown> | undefined,
	allowed: readonly string[],
): void {
	if (!cursor) return;
	for (const key of Object.keys(cursor)) {
		if (!allowed.includes(key)) throw new Error("Invalid cursor");
	}
}

function jsonEncodedCharBytes(code: number, isSurrogatePair: boolean): number {
	if (code < 0x80) {
		if (code >= 0x20) return code === 0x22 || code === 0x5c ? 2 : 1;
		return code === 0x08 ||
			code === 0x09 ||
			code === 0x0a ||
			code === 0x0c ||
			code === 0x0d
			? 2
			: 6;
	}
	if (code < 0x800) return 2;
	if (code >= 0xd800 && code <= 0xdfff) return isSurrogatePair ? 4 : 6;
	return 3;
}

export function sliceStringToFitBytes(
	text: string,
	start: number,
	maxBytes: number,
	startHint?: { offset: number; codeUnit: number },
): {
	text: string;
	nextOffset: number;
	nextCodeUnit: number;
	hasMore: boolean;
} {
	let unit = 0;
	let offset = 0;
	if (start > 0) {
		if (startHint && startHint.offset <= start) {
			offset = startHint.offset;
			unit = startHint.codeUnit;
		}
		while (offset < start && unit < text.length) {
			const code = text.charCodeAt(unit);
			if (code >= 0xd800 && code <= 0xdbff && unit + 1 < text.length) {
				const next = text.charCodeAt(unit + 1);
				if (next >= 0xdc00 && next <= 0xdfff) unit += 2;
				else unit += 1;
			} else {
				unit += 1;
			}
			offset++;
		}
	}
	if (unit >= text.length) {
		return {
			text: "",
			nextOffset: start,
			nextCodeUnit: text.length,
			hasMore: false,
		};
	}
	const startUnit = unit;
	let bytes = 2; // enclosing JSON quotes
	while (unit < text.length) {
		const code = text.charCodeAt(unit);
		let isPair = false;
		if (code >= 0xd800 && code <= 0xdbff && unit + 1 < text.length) {
			const next = text.charCodeAt(unit + 1);
			if (next >= 0xdc00 && next <= 0xdfff) isPair = true;
		}
		const charBytes = jsonEncodedCharBytes(code, isPair);
		if (offset > start && bytes + charBytes > maxBytes) break;
		bytes += charBytes;
		unit += isPair ? 2 : 1;
		offset++;
	}
	return {
		text: text.slice(startUnit, unit),
		nextOffset: offset,
		nextCodeUnit: unit,
		hasMore: unit < text.length,
	};
}

export function sliceCharsToFitBytes(
	chars: readonly string[],
	start: number,
	maxBytes: number,
): { text: string; nextOffset: number } {
	if (start >= chars.length) return { text: "", nextOffset: start };
	let bytes = 2;
	let end = start;
	while (end < chars.length) {
		const ch = chars[end]!;
		const charBytes = jsonEncodedCharBytes(ch.charCodeAt(0), ch.length > 1);
		if (end > start && bytes + charBytes > maxBytes) break;
		bytes += charBytes;
		end++;
	}
	return {
		text: chars.slice(start, end).join(""),
		nextOffset: end,
	};
}

export function packPage<T>(
	items: readonly T[],
	maxItems: number,
	hasMoreRows: boolean,
	maxBytes: number,
	makeCursor: (returnedCount: number, lastItem: T) => Record<string, unknown>,
	remainingCount?: (returnedCount: number) => number,
) {
	const capped = items.slice(0, maxItems);
	const results: T[] = [];
	let itemsBytes = 0;
	for (const item of capped) {
		const nextCount = results.length + 1;
		const itemBytes = Buffer.byteLength(JSON.stringify(item));
		const nextItemsBytes =
			itemsBytes + (results.length > 0 ? 1 : 0) + itemBytes;
		const extraRows = hasMoreRows || nextCount < items.length;
		const rem = remainingCount && extraRows ? remainingCount(nextCount) : 0;
		const shell = {
			results: [],
			n_returned: nextCount,
			...(rem > 0 ? { remaining: rem } : {}),
			...(extraRows
				? {
						has_more: true,
						next_cursor: encodeCursor(makeCursor(nextCount, item)),
					}
				: {}),
		};
		if (
			results.length > 0 &&
			Buffer.byteLength(JSON.stringify(shell)) + nextItemsBytes > maxBytes
		)
			break;
		itemsBytes = nextItemsBytes;
		results.push(item);
	}
	const has_more = hasMoreRows || results.length < items.length;
	const last = results.at(-1);
	const remaining =
		remainingCount && has_more ? remainingCount(results.length) : 0;
	return {
		results,
		n_returned: results.length,
		...(remaining > 0 ? { remaining } : {}),
		...(has_more && last !== undefined
			? {
					has_more: true,
					next_cursor: encodeCursor(makeCursor(results.length, last)),
				}
			: {}),
	};
}
