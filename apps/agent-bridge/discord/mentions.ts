function mention(content: string, botId: string) {
	if (!/^\d+$/.test(botId)) return null;
	return new RegExp(
		"<@!?" + botId + ">|(?<![\\p{L}\\p{N}_@])@bot(?![\\p{L}\\p{N}_-])",
		"iu",
	).exec(content);
}

export function mentionsBot(content: string, botId: string): boolean {
	return mention(content, botId) !== null;
}

// A bare tag has an empty instruction; an untagged reply uses its whole text.
export function textAfterMention(
	content: string,
	botId: string,
): string | null {
	const match = mention(content, botId);
	return match ? content.slice(match.index + match[0].length).trim() : null;
}

export function selectionKeyword(
	content: string,
	botId: string,
): string | null {
	const first = textAfterMention(content, botId)?.split(/\s+/, 1)[0];
	return first ? first.toLowerCase() : null;
}
