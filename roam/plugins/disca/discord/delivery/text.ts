export const DISCORD_TEXT_LIMIT = 2_000;

export function splitDiscordMessage(
	text: string,
	limit = DISCORD_TEXT_LIMIT,
): string[] {
	const chunks: string[] = [];
	let remaining = text.trim();
	while (remaining.length > limit) {
		const splitAt = findSplit(remaining, limit);
		chunks.push(remaining.slice(0, splitAt).trimEnd());
		remaining = remaining.slice(splitAt).trimStart();
	}
	if (remaining) chunks.push(remaining);
	return chunks;
}

function findSplit(text: string, limit: number): number {
	const newline = text.lastIndexOf("\n", limit);
	if (newline >= limit / 2) return newline;
	const space = text.lastIndexOf(" ", limit);
	if (space >= limit / 2) return space;
	const boundary = limit;
	return isHighSurrogate(text.charCodeAt(boundary - 1))
		? boundary - 1
		: boundary;
}

function isHighSurrogate(code: number): boolean {
	return code >= 0xd800 && code <= 0xdbff;
}
