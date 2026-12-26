// Where somebody put the figure: at a distance from the edge nearest to it, so it goes along when that edge moves.
import type { Point } from "../shared/roam-floating/drag.ts";

export type Around = { readonly box: DOMRect; readonly chat: DOMRect };
type Size = { readonly width: number; readonly height: number };

const ACROSS = {
	boxLeft: ({ box }: Around) => box.left,
	boxRight: ({ box }: Around) => box.right,
	chatLeft: ({ chat }: Around) => chat.left,
	chatRight: ({ chat }: Around) => chat.right,
};
const DOWN = {
	boxTop: ({ box }: Around) => box.top,
	boxBottom: ({ box }: Around) => box.bottom,
	chatTop: ({ chat }: Around) => chat.top,
};
/** `by`: from the edge to the figure's left or top. */
type Grip<Edge> = { readonly edge: Edge; readonly by: number };
export type Held = {
	readonly across: Grip<keyof typeof ACROSS>;
	readonly down: Grip<keyof typeof DOWN>;
};

function nearest<Edge extends string>(
	edges: Record<Edge, (around: Around) => number>,
	around: Around,
	start: number,
	length: number,
): Grip<Edge> {
	const away = (edge: Edge) => {
		const by = start - edges[edge](around);
		return Math.min(Math.abs(by), Math.abs(by + length));
	};
	const edge = (Object.keys(edges) as Edge[]).reduce((best, other) =>
		away(other) < away(best) ? other : best,
	);
	return { edge, by: start - edges[edge](around) };
}

export const holdOn = (at: Point, size: Size, around: Around): Held => ({
	across: nearest(ACROSS, around, at.x, size.width),
	down: nearest(DOWN, around, at.y, size.height),
});

export const placeAt = ({ across, down }: Held, around: Around): Point => ({
	x: ACROSS[across.edge](around) + across.by,
	y: DOWN[down.edge](around) + down.by,
});

const key = (session: string) => `howaboua.bots.${session}`;

export function recall(session: string): Held | undefined {
	try {
		const { across, down } = JSON.parse(
			localStorage.getItem(key(session)) ?? "{}",
		) as Partial<Held>;
		return across &&
			down &&
			across.edge in ACROSS &&
			down.edge in DOWN &&
			Number.isFinite(across.by) &&
			Number.isFinite(down.by)
			? { across, down }
			: undefined;
	} catch {
		return;
	}
}

export function remember(session: string, held: Held) {
	try {
		localStorage.setItem(key(session), JSON.stringify(held));
	} catch {
		// The browser refuses to keep anything. It holds on until the page closes.
	}
}
