export interface Turn {
	role: "user" | "assistant";
	text: string;
}

const MAX_TURN_CHARS = 3_000;
const MAX_CHARS = 16_000;
const MAX_TURNS = 10;

// A request says what it wants first, a reply where things stand last.
const cut = ({ role, text }: Turn, limit: number) =>
	role === "user" ? text.slice(0, limit) : text.slice(-limit);

export function clipTurn(turn: Turn): string {
	if (turn.text.length <= MAX_TURN_CHARS) return turn.text;
	const kept = cut(turn, MAX_TURN_CHARS);
	return turn.role === "user" ? `${kept} [truncated]` : `[truncated] ${kept}`;
}

/** What was said lately, for a model that has none of the conversation cached. */
export function recentTurns(turns: readonly Turn[]): Turn[] {
	const kept: Turn[] = [];
	let left = MAX_CHARS;
	for (const { role, text } of turns.slice(-MAX_TURNS).toReversed()) {
		if (left <= 0) break;
		const clipped = cut({ role, text }, left);
		left -= clipped.length;
		kept.push({ role, text: clipped });
	}
	return kept.toReversed();
}

export function textOf(
	content: string | readonly { type: string; text?: string }[],
): string {
	return typeof content === "string"
		? content
		: content
				.flatMap(({ text, type }) =>
					type === "text" && text !== undefined ? [text] : [],
				)
				.join("\n");
}
