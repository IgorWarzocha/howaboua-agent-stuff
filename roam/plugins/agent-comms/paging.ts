import { hash } from "node:crypto";
import type { JsonValue } from "@earendil-works/pi-roam/v1";

export const BROWSE_PAGE_LIMIT = 20;
const BROWSE_BYTES = 16_000;
export const READ_BYTES = 28_000;

/** Bind positions to the original request. Access is checked afresh on every call. */
export function pageCursor(scope: readonly unknown[], raw?: string) {
	function encode(position: number, offset: number) {
		const digest = hash(
			"sha256",
			JSON.stringify([scope, position, offset]),
			"base64url",
		);
		return [position, offset, digest.slice(0, 16)].join(".");
	}
	const [at, skip] = raw?.split(".") ?? [];
	const position = at === undefined ? undefined : Number(at);
	const offset = skip === undefined ? 0 : Number(skip);
	if (
		position !== undefined &&
		(!Number.isSafeInteger(position) ||
			position < 1 ||
			!Number.isSafeInteger(offset) ||
			offset < 0 ||
			raw !== encode(position, offset))
	)
		throw new Error(
			"Invalid or stale cursor. Restart with the original arguments",
		);
	return {
		position,
		offset,
		page: (next?: number, skip = 0): Record<string, JsonValue> =>
			next === undefined
				? { has_more: false }
				: { has_more: true, next_cursor: encode(next, skip) },
	};
}

export type PageCursor = ReturnType<typeof pageCursor>;

export function jsonBytes(value: unknown) {
	return Buffer.byteLength(JSON.stringify(value));
}

/** The first omitted hit starts the next page, even when a byte cut wins over the item limit. */
export function browsePage<T extends JsonValue>(
	items: T[],
	cursor: PageCursor,
	key: string,
	position: (item: T, index: number) => number,
	metadata: Record<string, JsonValue> = {},
): Record<string, JsonValue> {
	let available =
		BROWSE_BYTES -
		jsonBytes({
			[key]: [],
			...metadata,
			...cursor.page(Number.MAX_SAFE_INTEGER),
		});
	let count = 0;
	for (const item of items) {
		if (count === BROWSE_PAGE_LIMIT) break;
		available -= jsonBytes(item) + (count ? 1 : 0);
		if (available < 0) break;
		count++;
	}
	if (!count && items.length) throw new Error("Item exceeds page budget");
	return {
		[key]: items.slice(0, count),
		...metadata,
		...cursor.page(
			count < items.length ? position(items[count]!, count) : undefined,
		),
	};
}

/** Inclusive start, exclusive end in UTF-16. Budget counts escaped JSON text without its quotes. */
export function textPageEnd(body: string, offset: number, available: number) {
	if (
		!Number.isSafeInteger(offset) ||
		offset < 0 ||
		offset > body.length ||
		(body.codePointAt(offset - 1) ?? 0) > 0xffff
	)
		throw new Error("Invalid text offset");
	let lo = offset;
	let hi = Math.min(body.length, offset + available);
	while (lo < hi) {
		const end = Math.ceil((lo + hi) / 2);
		if (jsonBytes(body.slice(offset, end)) - 2 <= available) lo = end;
		else hi = end - 1;
	}
	if (lo < body.length && (body.codePointAt(lo - 1) ?? 0) > 0xffff) lo--;
	return lo;
}
