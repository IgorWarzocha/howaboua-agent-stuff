import type { GraphNode } from "../contract.ts";
import type { Orbit } from "./constellation.ts";
export interface SimNode extends GraphNode {
	orbit?: Orbit | undefined;
	x: number;
	y: number;
	vx: number;
	vy: number;
	radius: number;
}

function radiusForNode(node: GraphNode, compact: boolean): number {
	if (node.ghost) return compact ? 4.5 : 5.5;
	const base = compact ? 5.5 : 6.5;
	const growth = Math.min(
		compact ? 8 : 15,
		Math.sqrt(node.degree + 1) * (compact ? 2.1 : 3.1),
	);
	return base + growth + (node.pinned ? 2 : 0);
}

export function seedSimNodes(
	nodes: readonly GraphNode[],
	prevMap: ReadonlyMap<string, SimNode>,
	compact: boolean,
	anchors: ReadonlyMap<string, Orbit>,
	edges: readonly { source: string; target: string }[],
): SimNode[] {
	const spread = compact
		? 110
		: Math.min(520, Math.max(180, Math.sqrt(nodes.length) * 62));
	const goldenAngle = Math.PI * (3 - Math.sqrt(5));
	const linked = new Map<string, Orbit>();
	for (const { source, target } of edges) {
		const a = anchors.get(source),
			b = anchors.get(target);
		if (a) linked.set(target, a);
		if (b) linked.set(source, b);
	}
	return nodes.map((node, index) => {
		const orbit = anchors.get(node.id);
		const prev = prevMap.get(node.id);
		const near = linked.get(node.id);
		const r = near ? 86 : spread * Math.sqrt((index + 0.5) / nodes.length);
		const theta = index * goldenAngle;
		return {
			...node,
			orbit,
			x: orbit?.x ?? prev?.x ?? (near?.x ?? 0) + Math.cos(theta) * r,
			y: orbit?.y ?? prev?.y ?? (near?.y ?? 0) + Math.sin(theta) * r,
			vx: 0,
			vy: 0,
			radius:
				orbit?.hub === "project"
					? 23
					: orbit?.hub
						? 17
						: orbit
							? Math.min(13, radiusForNode(node, false))
							: radiusForNode(node, compact),
		};
	});
}

export function stepSimulation(
	nodes: SimNode[],
	edges: readonly { source: string; target: string; crossSpace: boolean }[],
	alpha: number,
	repel: number,
	linkDist: number,
	pinnedId: string | null,
	anchors: ReadonlyMap<string, Orbit>,
) {
	const n = nodes.length;
	if (n === 0) return;
	const byId = new Map<string, SimNode>();
	for (const node of nodes) byId.set(node.id, node);

	// Repulsion
	for (let i = 0; i < n; i++) {
		const a = nodes[i]!;
		for (let j = i + 1; j < n; j++) {
			const b = nodes[j]!;
			let dx = b.x - a.x;
			let dy = b.y - a.y;
			let distSq = dx * dx + dy * dy;
			if (distSq < 1) {
				dx = Math.cos(i + j);
				dy = Math.sin(i + j);
				distSq = dx * dx + dy * dy;
			}
			if (distSq > 420_000) continue;
			const dist = Math.sqrt(distSq);
			const minDist = a.radius + b.radius + (a.orbit && b.orbit ? 29 : 16);
			const force =
				(a.orbit && b.orbit ? Math.max(0, minDist - dist) * 0.35 : 0) +
				(repel * alpha) / Math.max(distSq, minDist * minDist * 0.45);
			const fx = (dx / dist) * force;
			const fy = (dy / dist) * force;
			if (a.id !== pinnedId) {
				a.vx -= fx;
				a.vy -= fy;
			}
			if (b.id !== pinnedId) {
				b.vx += fx;
				b.vy += fy;
			}
		}
	}

	// Spring attraction along edges
	const hasAnchors = anchors.size >= 2;
	for (const edge of edges) {
		const a = byId.get(edge.source);
		const b = byId.get(edge.target);
		if (!a || !b) continue;
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const dist = Math.sqrt(dx * dx + dy * dy) || 1;
		let desired =
			(edge.crossSpace && hasAnchors ? linkDist * 1.45 : linkDist) +
			(a.radius + b.radius) * 0.7;
		if ((a.degree >= 6 || b.degree >= 6) && (a.ghost || b.ghost)) {
			desired *= 1.22;
		}
		const stiffness =
			hasAnchors && !a.ghost && !b.ghost
				? edge.crossSpace
					? 0.001
					: 0.009
				: 0.05;
		const delta = (dist - desired) * stiffness * alpha;
		const fx = (dx / dist) * delta;
		const fy = (dy / dist) * delta;
		if (a.id !== pinnedId) {
			a.vx += fx;
			a.vy += fy;
		}
		if (b.id !== pinnedId) {
			b.vx -= fx;
			b.vy -= fy;
		}
	}

	// Place-territory gravity (or gentle center gravity) + damping
	const damping = 0.84;
	for (const node of nodes) {
		if (node.id === pinnedId) {
			node.vx = 0;
			node.vy = 0;
			continue;
		}
		const anchor = node.orbit;
		if (anchor) {
			const g = (anchor.hub ? 0.24 : 0.11) * alpha;
			const parent = anchor.parent ? byId.get(anchor.parent) : undefined;
			if (parent?.orbit) {
				node.vx += (parent.x - parent.orbit.x) * g * 0.8;
				node.vy += (parent.y - parent.orbit.y) * g * 0.8;
			}
			node.vx = (node.vx + (anchor.x - node.x) * g) * damping;
			node.vy = (node.vy + (anchor.y - node.y) * g) * damping;
		} else {
			const g = (node.ghost && hasAnchors ? 0.004 : 0.016) * alpha;
			node.vx = (node.vx - node.x * g) * damping;
			node.vy = (node.vy - node.y * g) * damping;
		}
		node.x += Math.max(-28, Math.min(28, node.vx));
		node.y += Math.max(-28, Math.min(28, node.vy));
	}
}
