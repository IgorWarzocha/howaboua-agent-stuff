// Where the graph puts agents and how its lines run between them.

import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { SwarmPost } from "../contract.ts";

export type Point = { readonly x: number; readonly y: number };

export type Link = {
	readonly from: ConversationKey;
	readonly to: ConversationKey;
	readonly count: number;
	/** The newest post it carried. */
	readonly seq: number;
};

/** Half a node, in pixels: `.node` in the stylesheet. */
export const NODE = { x: 52, y: 15 };
const ARROW_GAP = 3;
/** How far a line bows, so the two directions of a pair stay apart. */
const BOW = 0.12;

/** One line per direction between two agents, for every post from one that speaks to the other. */
export function linksOf(posts: readonly SwarmPost[]): readonly Link[] {
	const links = new Map<string, Link>();
	for (const { by, to, seq } of posts) {
		if (!by) continue;
		for (const target of to) {
			const key = by + " " + target;
			links.set(key, {
				from: by,
				to: target,
				count: (links.get(key)?.count ?? 0) + 1,
				seq,
			});
		}
	}
	return [...links.values()];
}

/** The lead in the middle, the others around it. */
export function placeNodes(
	lead: ConversationKey,
	others: readonly ConversationKey[],
	width: number,
	height: number,
): ReadonlyMap<ConversationKey, Point> {
	const center = { x: width / 2, y: height / 2 };
	const radius = {
		x: Math.max(0, center.x - NODE.x - 8),
		y: Math.max(0, center.y - NODE.y - 8),
	};
	const places = new Map<ConversationKey, Point>([[lead, center]]);
	others.forEach((conversation, at) => {
		const angle = (at / others.length) * 2 * Math.PI - Math.PI / 2;
		places.set(conversation, {
			x: center.x + Math.cos(angle) * radius.x,
			y: center.y + Math.sin(angle) * radius.y,
		});
	});
	return places;
}

/** A bowed line from the edge of one node to the edge of the other. */
export function linkPath(from: Point, to: Point): string {
	const bend = {
		x: (from.x + to.x) / 2 - (to.y - from.y) * BOW,
		y: (from.y + to.y) / 2 + (to.x - from.x) * BOW,
	};
	const start = edgeOf(from, bend, 0);
	const end = edgeOf(to, bend, ARROW_GAP);
	return `M${start.x} ${start.y}Q${bend.x} ${bend.y} ${end.x} ${end.y}`;
}

/** Where the line from `node` towards `toward` leaves the node's box. */
function edgeOf(node: Point, toward: Point, gap: number): Point {
	const dx = toward.x - node.x;
	const dy = toward.y - node.y;
	const scale = Math.min(
		(NODE.x + gap) / Math.max(Math.abs(dx), 0.001),
		(NODE.y + gap) / Math.max(Math.abs(dy), 0.001),
		1,
	);
	return { x: node.x + dx * scale, y: node.y + dy * scale };
}
