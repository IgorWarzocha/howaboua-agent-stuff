import {
	type GraphGrouping,
	type Group,
	groupFor,
	placeGroup,
} from "./graph-groups.ts";
import { visibleItems, type Members } from "./hub-visibility.ts";
import { linkAffinity } from "./link-affinity.ts";
import type { GraphData, GraphNode, LibraryOverview } from "../contract.ts";

export interface Orbit {
	x: number;
	y: number;
	parent?: string;
	hub?: Group["kind"];
	halo?: number;
	bridge?: boolean;
	owners?: Set<string>;
	owner?: string;
	hidden?: number;
	total?: number;
}

interface Cluster {
	group: Group;
	owners?: Set<string>;
	docs: GraphNode[];
	sessions: Cluster[];
	radius: number;
}

// Only visible nodes and their known ancestors participate. Ownership never
// enters the link list: counts, degree, wikilink navigation and arrows stay real.
export function constellation(
	{ nodes, edges }: GraphData,
	overview: LibraryOverview,
	spacing: number,
	mode: GraphGrouping,
	expanded: ReadonlySet<string>,
	query: string,
) {
	const spaces = new Map(overview.spaces.map((s) => [s.id, s]));
	const clusters = new Map<string, Cluster>();
	function cluster(group: Group) {
		let c = clusters.get(group.id);
		if (!c) {
			c = { group, docs: [], sessions: [], radius: 0 };
			clusters.set(group.id, c);
		}
		return c;
	}
	for (const node of nodes) {
		if (node.ghost) continue;
		const group = groupFor(node, mode, overview, spaces);
		if (group) cluster(group).docs.push(node);
		const owner = spaces.get(node.space);
		if (group?.kind === "topic" && owner) cluster(placeGroup(owner));
	}
	const roots: Cluster[] = [];
	for (const c of clusters.values()) {
		let project: Cluster | undefined;
		let parent = mode === "Places" ? c.group.place?.parentId : undefined;
		const seen = new Set([c.group.place?.id]);
		while (parent && !seen.has(parent) && c.group.kind !== "project") {
			seen.add(parent);
			const ancestor = spaces.get(parent);
			if (ancestor?.kind === "project") {
				project = cluster(placeGroup(ancestor));
				break;
			}
			parent = ancestor?.parentId;
		}
		if (project) project.sessions.push(c);
		else roots.push(c);
	}
	const members: Members = new Map();
	const names = new Map<string, string>();
	for (const { group, docs } of clusters.values()) {
		members.set(
			group.id,
			docs.map((n) => n.id),
		);
		names.set(group.id, group.name);
	}
	for (const c of clusters.values()) {
		if (c.group.kind === "topic") {
			c.owners = new Set();
			for (const n of c.docs) {
				const owner = "place:" + n.space;
				c.owners.add(owner);
				members.get(owner)?.push(n.id);
			}
		}
		for (const child of c.sessions)
			for (const n of child.docs) members.get(c.group.id)?.push(n.id);
	}
	const shown = visibleItems(nodes, edges, members, names, expanded, query);
	for (const c of clusters.values())
		c.docs = c.docs.filter((n) => shown.visible.has(n.id));
	const targets = new Map<string, Orbit>();
	const hubs: GraphNode[] = [];
	const order = (a: Cluster, b: Cluster) =>
		a.group.id.localeCompare(b.group.id);
	function place(c: Cluster, x: number, y: number, parent?: string) {
		const { id: hub, name, kind, place: owner } = c.group;
		hubs.push({
			id: hub,
			label: name,
			space: owner?.id ?? "",
			spaceName: owner?.name ?? "",
			path: "",
			tags: [],
			noteType: "",
			degree: 0,
			pinned: false,
			ghost: false,
			inFocus: true,
		});
		const orbit: Orbit = { x, y, hub: kind, ...(parent ? { parent } : {}) };
		targets.set(hub, orbit);
		if (c.owners) orbit.owners = c.owners;
		orbit.total = members.get(hub)?.length ?? 0;
		orbit.hidden =
			members.get(hub)?.filter((id) => !shown.visible.has(id)).length ?? 0;
		const docs = c.docs.sort((a, b) => a.id.localeCompare(b.id));
		const local =
			(docs.length ? 64 + Math.sqrt(docs.length) * 28 : 40) * spacing;
		if (docs.length > 1) orbit.halo = local + 10;
		docs.forEach((doc, i) => {
			const angle =
				i * Math.PI * (3 - Math.sqrt(5)) - (kind === "project" ? 1.25 : 0.7);
			const r = Math.sqrt(0.24 + (0.76 * (i + 0.5)) / docs.length) * local;
			targets.set(doc.id, {
				parent: hub,
				...(kind === "topic" ? { owner: "place:" + doc.space } : {}),
				x: x + r * Math.cos(angle),
				y: y + r * Math.sin(angle),
			});
		});
		c.radius = local + 20;
		if (!c.sessions.length) return;
		const children = c.sessions.sort(order);
		const weights = children.map(
			(s) => (84 + Math.sqrt(s.docs.length) * 28) * spacing,
		);
		const sum = weights.reduce((a, b) => a + b, 0);
		const max = Math.max(...weights);
		const distance = Math.max(local + max + 36, (sum / Math.PI) * 1.15);
		let angle = -Math.PI / 2;
		children.forEach((child, i) => {
			const arc = (weights[i]! / sum) * Math.PI * 2;
			const a = angle + arc / 2;
			place(child, x + Math.cos(a) * distance, y + Math.sin(a) * distance, hub);
			angle += arc;
		});
	}
	// Lay out each project around its own origin first. Pack whole constellations,
	// not individual notes. Within each project, sibling sessions can lean
	// toward each other without moving their parent or changing ownership.
	const groups = roots.sort(order).map((root) => {
		place(root, 0, 0);
		const clusters = [root, ...root.sessions];
		return {
			clusters,
			points: clusters.flatMap((c) => [
				targets.get(c.group.id)!,
				...c.docs.map((n) => targets.get(n.id)!),
			]),
		};
	});
	const { strength, positionBridges } = linkAffinity(shown.edges, targets);
	const center = (c: Cluster) => targets.get(c.group.id)!;
	const affinity = (a: Cluster, b: Cluster) => strength(a.group.id, b.group.id);
	for (const group of groups) {
		const siblings = group.clusters.slice(1);
		const original = new Map(siblings.map((c) => [c, { ...center(c) }]));
		for (let pass = 0; pass < 6; pass++) {
			for (let i = 0; i < siblings.length; i++)
				for (let j = i + 1; j < siblings.length; j++) {
					const a = siblings[i]!,
						b = siblings[j]!;
					const x = center(b).x - center(a).x,
						y = center(b).y - center(a).y;
					const d = Math.hypot(x, y) || 1;
					const weight = affinity(a, b);
					const gap = (a.radius + b.radius) * (1 - 0.32 * weight);
					const move = ((d - gap) * (d < gap ? 0.48 : 0.18 * weight)) / d;
					if (!move) continue;
					for (const [c, sign] of [
						[a, 1],
						[b, -1],
					] as const) {
						const hub = center(c);
						hub.x += sign * x * move;
						hub.y += sign * y * move;
					}
				}
			for (const c of siblings) {
				const p = center(c);
				const r = Math.hypot(p.x, p.y);
				const min = c.radius + group.clusters[0]!.radius;
				if (r < min) {
					const source = r > 1 ? p : original.get(c)!;
					const factor = min / Math.hypot(source.x, source.y);
					p.x = source.x * factor;
					p.y = source.y * factor;
				}
			}
		}
		for (const c of siblings) {
			const hub = center(c);
			// Restore local offsets after moving the session as a unit.
			for (const doc of c.docs) {
				const p = targets.get(doc.id)!;
				p.x += hub.x - original.get(c)!.x;
				p.y += hub.y - original.get(c)!.y;
			}
		}
	}
	// Find the closest clear position along candidate rays, considering
	// individual session disks rather than a huge enclosing project circle.
	const packed: Cluster[] = [];

	for (const group of groups.sort(
		(a, b) => b.points.length - a.points.length,
	)) {
		const pairs = group.clusters.flatMap((c) =>
			packed.map((other) => {
				const related =
					center(c).owners?.has(other.group.id) ||
					center(other).owners?.has(c.group.id);
				const weight = affinity(c, other);
				return {
					local: center(c),
					remote: center(other),
					weight: related ? 1 : weight,
					gap: (c.radius + other.radius + 26) * (1 - 0.43 * weight),
				};
			}),
		);
		const ties = pairs.filter((p) => p.weight >= 0.1);
		const total = Math.max(
			1,
			ties.reduce((sum, p) => sum + p.weight, 0),
		);
		const turns = ties.length && group.clusters.length > 1 ? 8 : 1;
		let best = Infinity,
			dx = 0,
			dy = 0,
			cos = 1,
			sin = 0;
		for (let k = 0; k < turns; k++) {
			const a = (k * 2 * Math.PI) / turns,
				cs = Math.cos(a),
				sn = Math.sin(a);
			const offsets = pairs.map(({ local, remote, gap, weight }) => ({
				x: remote.x - local.x * cs + local.y * sn,
				y: remote.y - local.y * cs - local.x * sn,
				gap,
				weight,
			}));
			for (let i = 0; i < 24; i++) {
				const angle = -Math.PI / 2 + (i * Math.PI) / 12;
				const ux = Math.cos(angle),
					uy = Math.sin(angle);
				let distance = 0;
				for (const { x, y, gap } of offsets) {
					const disc = gap * gap - (x * uy - y * ux) ** 2;
					if (disc > 0)
						distance = Math.max(distance, x * ux + y * uy + Math.sqrt(disc));
				}
				let pull = 0;
				for (const { x, y, weight } of offsets)
					if (weight >= 0.1)
						pull += weight * Math.hypot(x - ux * distance, y - uy * distance);
				const score = distance + (2 * pull) / total;
				if (score < best) {
					best = score;
					dx = ux * distance;
					dy = uy * distance;
					cos = cs;
					sin = sn;
				}
			}
		}
		for (const p of group.points) {
			const { x, y } = p;
			p.x = dx + x * cos - y * sin;
			p.y = dy + x * sin + y * cos;
		}
		packed.push(...group.clusters);
	}
	positionBridges();
	return {
		targets,
		members,
		edges: shown.edges,
		nodes: [...hubs, ...nodes.filter((n) => shown.visible.has(n.id))],
	};
}
