import type { Orbit } from "./constellation.ts";
interface Point {
	id: string;
	x: number;
	y: number;
	radius: number;
	orbit?: Orbit | undefined;
}
interface Camera {
	x: number;
	y: number;
	zoom: number;
}

// Interpolate a display copy only. Hidden items never rejoin the physics loop.
export function hubMotion<T extends Point>(
	before: Map<string, T>,
	after: T[],
	from: Camera,
	to: Camera,
) {
	const end = new Map(after.map((n) => [n.id, n]));
	const leaving = [...before.values()].filter(
		(n) => !end.has(n.id) && n.orbit?.parent && end.has(n.orbit.parent),
	);
	const start = performance.now();
	return () => {
		const t =
			1 - Math.pow(1 - Math.min(1, (performance.now() - start) / 220), 3);
		if (t >= 1) return null;
		const ratio = from.zoom / to.zoom;
		function tween(node: T, a: Point, b: Point, r: number) {
			return {
				...node,
				x: ((a.x + from.x) * ratio - to.x) * (1 - t) + b.x * t,
				y: ((a.y + from.y) * ratio - to.y) * (1 - t) + b.y * t,
				radius: r,
			};
		}
		return [
			...after.map((n) => {
				const old = before.get(n.id);
				return tween(
					n,
					old ?? before.get(n.orbit?.parent ?? "") ?? n,
					n,
					(old?.radius ?? 0) * ratio * (1 - t) + n.radius * t,
				);
			}),
			...leaving.map((n) =>
				tween(n, n, end.get(n.orbit!.parent!)!, n.radius * ratio * (1 - t)),
			),
		];
	};
}
