export const TEXT_BUDGET_BYTES = 32_000;

export function chunkForJson(
	value: string,
	offset = 0,
	maxBytes = TEXT_BUDGET_BYTES,
): { text: string; end: number } {
	let bytes = 2;
	let end = offset;
	while (end < value.length) {
		const point = value.codePointAt(end)!;
		const next = jsonCharacterBytes(point);
		if (bytes + next > maxBytes) break;
		bytes += next;
		end += point > 0xffff ? 2 : 1;
	}
	return { text: value.slice(offset, end), end };
}

function jsonCharacterBytes(point: number): number {
	if (point < 0x20) {
		return point === 8 ||
			point === 9 ||
			point === 10 ||
			point === 12 ||
			point === 13
			? 2
			: 6;
	}
	if (point === 0x22 || point === 0x5c) return 2;
	if (point < 0x80) return 1;
	if (point < 0x800) return 2;
	if (point >= 0xd800 && point <= 0xdfff) return 6;
	return point <= 0xffff ? 3 : 4;
}

export function resultPage(
	handle: string,
	offset: number,
	page: { text: string; end: number; length: number },
	field: "text" | "json",
) {
	const complete = page.end >= page.length;
	return {
		handle,
		offset,
		[field]: page.text,
		complete,
		...(complete ? {} : { next_offset: page.end }),
	};
}
