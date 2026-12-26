// The goal's parts, off the Board: a channel is one part, its threads the pieces of work, a completed one a filled box.

import type { SwarmSnapshot, SwarmThread } from "../contract.ts";

export type Part = {
	readonly channel: string;
	readonly pieces: readonly SwarmThread[];
	readonly done: number;
};

/** Parts in the order they were opened, finished ones last. Dropped pieces don't count. */
export function partsOf({ swarm, threads }: SwarmSnapshot): readonly Part[] {
	const pieces = threads.filter(
		(thread) => thread.id !== swarm.threadId && thread.status !== "abandoned",
	);
	const channels = Map.groupBy(pieces, (piece) => piece.channel);
	return [...channels]
		.map(([channel, own]) => ({
			channel,
			pieces: own,
			done: own.filter((piece) => piece.status === "completed").length,
		}))
		.sort((a, b) => Number(finished(a)) - Number(finished(b)));
}

export function finished(part: Part): boolean {
	return part.done === part.pieces.length;
}
