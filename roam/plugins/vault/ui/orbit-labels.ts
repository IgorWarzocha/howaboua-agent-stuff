import type { GraphNode } from "../contract.ts";
import type { Orbit } from "./constellation.ts";

interface Dot extends GraphNode {
	orbit?: Orbit | undefined;
	x: number;
	y: number;
	radius: number;
}
interface Box {
	x1: number;
	y1: number;
	x2: number;
	y2: number;
}
function overlaps(a: Box, b: Box) {
	return a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
}

export function orbitLabels(
	ctx: CanvasRenderingContext2D,
	nodes: Dot[],
	camera: { x: number; y: number; zoom: number },
	rect: DOMRect,
	overlays: DOMRect[],
	hover: string | null,
	neighbors: Set<string>,
	matches: Set<string>,
	searching: boolean,
	text: string,
	surface: string,
	color: (n: Dot) => string,
) {
	const z = camera.zoom;
	const { width, height } = rect;
	const left = -width / (2 * z) - camera.x,
		top = -height / (2 * z) - camera.y;
	const boxes: Box[] = nodes.map((n) => {
		const r = n.radius + (n.orbit?.hub ? 6 : 2) / z;
		return { x1: n.x - r, y1: n.y - r, x2: n.x + r, y2: n.y + r };
	});
	for (const overlay of overlays)
		boxes.push({
			x1: left + (overlay.left - rect.left) / z,
			y1: top + (overlay.top - rect.top) / z,
			x2: left + (overlay.right - rect.left) / z,
			y2: top + (overlay.bottom - rect.top) / z,
		});
	const hits: (Box & { hubId: string })[] = [];
	const projects = new Set(
		nodes.filter((n) => n.orbit?.hub === "project").map((n) => n.id),
	);
	function rank(n: Dot) {
		if (n.id === hover) return 0;
		if (matches.has(n.id)) return 1;
		if (n.orbit?.hub === "project") return 2;
		if (n.orbit?.hub) return 3;
		if (neighbors.has(n.id)) return 4;
		if (searching || hover) return Infinity;
		if (n.orbit?.bridge) return 4;
		if (n.pinned || n.degree >= 3 || projects.has(n.orbit?.parent ?? ""))
			return 5;
		return z > 0.8 || nodes.length < 30 ? 6 : Infinity;
	}
	const order = nodes
		.filter((n) => Number.isFinite(rank(n)))
		.sort(
			(a, b) =>
				rank(a) - rank(b) || b.degree - a.degree || a.id.localeCompare(b.id),
		);
	ctx.save();
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	for (const n of order) {
		const hub = n.orbit?.hub;
		const focused = n.id === hover;
		const size = (hub === "project" ? 15 : hub || focused ? 13 : 12) / z;
		ctx.font =
			(hub || focused ? "650 " : "500 ") + size + "px system-ui, sans-serif";
		const max =
			(focused
				? Math.min(300, width - 22)
				: hub
					? 170
					: Math.min(144, width * 0.31)) / z;
		const shorten = (value: string, limit: number) => {
			if (ctx.measureText(value).width <= limit) return value;
			const chars = Array.from(value).slice(0, 64);
			while (
				chars.length &&
				ctx.measureText(chars.join("") + "…").width > limit
			)
				chars.pop();
			return chars.join("") + "…";
		};
		const owner =
			(focused || (n.orbit?.owner && neighbors.has(n.id))) &&
			!hub &&
			!n.ghost &&
			n.spaceName
				? shorten(n.spaceName, max * 0.4) + " · "
				: "";
		const count =
			n.orbit?.hidden && n.orbit.total
				? " · " +
					(n.orbit.hidden === n.orbit.total
						? n.orbit.total
						: n.orbit.total - n.orbit.hidden + "/" + n.orbit.total)
				: "";
		const label =
			owner +
			shorten(n.label, max - ctx.measureText(owner + count).width) +
			count;
		const w = ctx.measureText(label).width / 2 + 4 / z,
			h = size * 0.7 + 1 / z;
		const gap = n.radius + (hub ? 8 : 4) / z;
		const offsets = [
			[0, gap + h],
			[0, -gap - h],
			[gap + w, 0],
			[-gap - w, 0],
			[w * 0.65, gap + h],
			[-w * 0.65, gap + h],
			[w * 0.65, -gap - h],
			[-w * 0.65, -gap - h],
		];
		if (hub || n.orbit?.bridge || focused || matches.has(n.id)) {
			for (let i = 1; i <= 6; i++) {
				const d = gap + h * (2 * i + 1);
				offsets.push([0, -d], [0, d], [d + w, 0], [-d - w, 0]);
			}
		}
		for (const [dx = 0, dy = 0] of offsets) {
			// Edge hubs can fit a vertical leader even when centred text would clip.
			const x =
					hub && !dx && n.x >= left && n.x <= left + width / z
						? Math.max(
								left + w + 2 / z,
								Math.min(left + width / z - w - 2 / z, n.x),
							)
						: n.x + dx,
				y = n.y + dy;
			const box = { x1: x - w, y1: y - h, x2: x + w, y2: y + h };
			if (
				box.x1 < left ||
				box.x2 > left + width / z ||
				box.y1 < top ||
				box.y2 > top + height / z ||
				boxes.some((b) => overlaps(b, box))
			)
				continue;
			boxes.push(box);
			if (Math.abs(dy) > gap + 2 * h || Math.abs(dx) > gap + w + h) {
				ctx.beginPath();
				ctx.moveTo(n.x + Math.sign(dx) * gap, n.y + Math.sign(dy) * gap);
				ctx.lineTo(dx ? x - Math.sign(dx) * w : n.x, y - Math.sign(dy) * h);
				ctx.lineWidth = 1 / z;
				ctx.globalAlpha = 0.55;
				ctx.strokeStyle = color(n);
				ctx.stroke();
				ctx.globalAlpha = 1;
			}
			ctx.lineJoin = "round";
			ctx.lineWidth = 3 / z;
			ctx.strokeStyle = surface;
			ctx.strokeText(label, x, y);
			ctx.fillStyle = hub ? color(n) : text;
			ctx.fillText(label, x, y);
			if (hub) hits.push({ ...box, hubId: n.id });
			break;
		}
	}
	ctx.restore();
	return hits;
}
