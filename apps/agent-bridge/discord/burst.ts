import type { ChannelMessage } from "./types.ts";

function chronological(a: ChannelMessage, b: ChannelMessage): number {
	return (
		a.createdAt.getTime() - b.createdAt.getTime() ||
		(a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
	);
}

function buildBurst(
	prior: readonly ChannelMessage[],
	trigger: ChannelMessage,
	windowMs: number,
	gapMs: number,
): ChannelMessage[] {
	// Intervening authors neither join nor interrupt the burst.
	const older = prior
		.filter(
			(item) =>
				item.id !== trigger.id &&
				item.authorId === trigger.authorId &&
				item.createdAt <= trigger.createdAt,
		)
		.sort(chronological);
	const selected = [trigger];
	const start = trigger.createdAt.getTime();
	let previous = start;
	for (const item of older.reverse()) {
		const at = item.createdAt.getTime();
		if (start - at > windowMs || previous - at > gapMs) break;
		selected.push(item);
		previous = at;
	}
	return selected.reverse();
}

function buildTail(
	prior: readonly ChannelMessage[],
	trigger: ChannelMessage,
	burst: readonly ChannelMessage[],
	limit: number,
): ChannelMessage[] {
	if (limit <= 0) return [];
	const excluded = new Set(burst.map((item) => item.id));
	return prior
		.filter(
			(item) => !excluded.has(item.id) && item.createdAt < trigger.createdAt,
		)
		.sort(chronological)
		.slice(-limit);
}

// Only standalone guild messages may include a burst or earlier channel text.
export function standaloneHistory(
	prior: readonly ChannelMessage[],
	trigger: ChannelMessage,
	windowMs: number,
	gapMs: number,
	tailCount: number,
) {
	const burst = buildBurst(prior, trigger, windowMs, gapMs);
	return {
		burst,
		tail: buildTail(prior, trigger, burst, tailCount),
		conversation: null,
		parent: null,
	};
}
