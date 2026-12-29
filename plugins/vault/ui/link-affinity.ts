import type { GraphData } from "../contract.ts";
import type { Orbit } from "./constellation.ts";

// A pair of documents contributes once even if both directions are present.
// Keep the original edges untouched for rendering, counts and navigation.
export function linkAffinity(
	edges: GraphData["edges"],
	targets: ReadonlyMap<string, Orbit>,
) {
	const external = new Map<string, Set<string>>();
	const counts = new Map<string, Map<string, number>>();
	const sizes = new Map<string, number>();
	for (const p of targets.values())
		if (p.parent && !p.hub) sizes.set(p.parent, (sizes.get(p.parent) ?? 0) + 1);
	function record(id: string, other: string, a: string, b: string) {
		let peers = external.get(id);
		if (!peers) {
			peers = new Set();
			external.set(id, peers);
		}
		if (peers.has(other)) return;
		peers.add(other);
		let row = counts.get(a);
		if (!row) {
			row = new Map();
			counts.set(a, row);
		}
		row.set(b, (row.get(b) ?? 0) + 1);
	}
	for (const { source, target } of edges) {
		const a = targets.get(source)?.parent,
			b = targets.get(target)?.parent;
		if (!a || !b || a === b) continue;
		record(source, target, a, b);
		record(target, source, b, a);
	}
	function strength(a: string, b: string) {
		const count = counts.get(a)?.get(b) ?? 0;
		if (!count) return 0;
		const scale = Math.max(5, Math.sqrt(sizes.get(a)! * sizes.get(b)!) * 0.5);
		return Math.min(1, (count / scale) ** 2);
	}
	function positionBridges() {
		for (const [id, peers] of external) {
			if (peers.size < 2) continue;
			const point = targets.get(id)!;
			const home = targets.get(point.parent!)!;
			const across = new Map<string, number>();
			for (const peer of peers) {
				const key = targets.get(peer)!.parent!;
				across.set(key, (across.get(key) ?? 0) + 1);
			}
			let dx = 0,
				dy = 0,
				total = 0,
				strongest = 0,
				primary = home;
			for (const [key, count] of [...across].sort(([a], [b]) =>
				a.localeCompare(b),
			)) {
				const hub = targets.get(key)!;
				if (count > strongest) {
					primary = hub;
					strongest = count;
				}
				const weight = Math.min(count, 4);
				dx += (hub.x - home.x) * weight;
				dy += (hub.y - home.y) * weight;
				total += weight;
			}
			// Keep a home bias even for a popular document. Distant outliers cannot
			// strand the bridge on the far side of an unrelated neighbourhood.
			point.bridge = peers.size >= 3;
			// Opposite pulls can cancel directly over the owner. In that case
			// use the strongest neighbour instead, with a stable tie-break.
			if (
				point.bridge &&
				Math.hypot(dx, dy) < (home.halo ?? 145) * total * 0.6
			) {
				dx = primary.x - home.x;
				dy = primary.y - home.y;
				total = 1;
			}
			const fraction = Math.min(
				(across.size > 1 && total > 1 ? 0.64 : 0.5) / total,
				(home.halo ?? 145) / Math.max(1, Math.hypot(dx, dy)),
			);
			const blend = Math.min(1, (peers.size - 1) / 3);
			point.x += (home.x + dx * fraction - point.x) * blend;
			point.y += (home.y + dy * fraction - point.y) * blend;
		}
	}
	return { strength, positionBridges };
}
