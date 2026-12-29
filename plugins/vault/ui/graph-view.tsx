// Interactive HTML5 Canvas force-directed constellation graph organized around Roam Places.
import {
	AddIcon,
	CalendarMonthIcon,
	CompressIcon,
	LanIcon,
	RefreshIcon,
	SettingsIcon,
	useAction,
} from "@earendil-works/pi-roam/v1/web";
import {
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type { GraphData, GraphNode } from "../contract.ts";
import {
	buildSpaceColorMap,
	colorForKey,
	colorForSpace,
	colorForType,
	resolveCssColor,
} from "./colors.ts";
import { useVault, type VaultApiHeld } from "./context.tsx";
import styles from "./vault.module.css";

type ColorMode = "space" | "type" | "tag";

interface SimNode extends GraphNode {
	x: number;
	y: number;
	vx: number;
	vy: number;
	radius: number;
}

interface SpaceAnchor {
	readonly space: string;
	readonly name: string;
	readonly x: number;
	readonly y: number;
	readonly count: number;
	readonly clusterR: number;
}

interface TerritoryHit {
	readonly space: string;
	readonly x1: number;
	readonly y1: number;
	readonly x2: number;
	readonly y2: number;
}

interface Rect {
	readonly x1: number;
	readonly y1: number;
	readonly x2: number;
	readonly y2: number;
}

interface Camera {
	x: number;
	y: number;
	zoom: number;
}

function nodeColor(
	node: GraphNode,
	mode: ColorMode,
	spaceColors: ReadonlyMap<string, string>,
): string {
	if (node.ghost) return "var(--semantic-color-text-secondary)";
	if (mode === "type") return colorForType(node.noteType);
	if (mode === "tag") return colorForKey(node.tags[0] ?? "");
	return colorForSpace(node.space, spaceColors);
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

function buildSpaceAnchors(
	nodes: readonly GraphNode[],
	enabled: boolean,
): ReadonlyMap<string, SpaceAnchor> {
	const anchors = new Map<string, SpaceAnchor>();
	if (!enabled) return anchors;

	const counts = new Map<string, { name: string; count: number }>();
	for (const node of nodes) {
		if (node.ghost) continue;
		const prev = counts.get(node.space);
		if (prev) prev.count += 1;
		else counts.set(node.space, { name: node.spaceName, count: 1 });
	}
	if (counts.size < 2) return anchors;

	const ordered = [...counts.entries()].sort(
		(a, b) => b[1].count - a[1].count || a[1].name.localeCompare(b[1].name),
	);

	const weights = ordered.map(([, info]) => Math.sqrt(info.count) + 0.6);
	const totalWeight = weights.reduce((sum, w) => sum + w, 0);
	const diameters = ordered.map(([, info]) =>
		Math.max(96, Math.sqrt(info.count) * 44 + 54),
	);
	const sumDiam = diameters.reduce((sum, d) => sum + d, 0);
	const ringRadius = Math.max(210, sumDiam / (2 * Math.PI));

	let angle = -Math.PI / 2;
	for (let i = 0; i < ordered.length; i++) {
		const [space, info] = ordered[i]!;
		const span = (weights[i]! / totalWeight) * Math.PI * 2;
		const mid = angle + span / 2;
		angle += span;
		anchors.set(space, {
			space,
			name: info.name,
			x: Math.cos(mid) * ringRadius,
			y: Math.sin(mid) * ringRadius,
			count: info.count,
			clusterR: diameters[i]! / 2,
		});
	}
	return anchors;
}

function seedSimNodes(
	nodes: readonly GraphNode[],
	prevMap: ReadonlyMap<string, SimNode>,
	compact: boolean,
	anchors: ReadonlyMap<string, SpaceAnchor>,
	edges: readonly { source: string; target: string }[],
): SimNode[] {
	const count = Math.max(1, nodes.length);
	const spread = compact
		? 110
		: Math.min(520, Math.max(180, Math.sqrt(count) * 62));
	const goldenAngle = Math.PI * (3 - Math.sqrt(5));
	const perSpaceIdx = new Map<string, number>();

	const seeded = nodes.map((node, index) => {
		const prev = prevMap.get(node.id);
		if (prev) {
			return {
				...node,
				x: prev.x,
				y: prev.y,
				vx: prev.vx * 0.4,
				vy: prev.vy * 0.4,
				radius: radiusForNode(node, compact),
			};
		}

		const anchor = anchors.get(node.space);
		if (!node.ghost && anchor) {
			const i = perSpaceIdx.get(node.space) ?? 0;
			perSpaceIdx.set(node.space, i + 1);
			const localR =
				anchor.clusterR * 0.72 * Math.sqrt((i + 0.5) / anchor.count);
			const theta = i * goldenAngle;
			return {
				...node,
				x: anchor.x + Math.cos(theta) * localR,
				y: anchor.y + Math.sin(theta) * localR,
				vx: 0,
				vy: 0,
				radius: radiusForNode(node, compact),
			};
		}

		const r = spread * Math.sqrt((index + 0.5) / count);
		const theta = index * goldenAngle;
		return {
			...node,
			x: Math.cos(theta) * r,
			y: Math.sin(theta) * r,
			vx: 0,
			vy: 0,
			radius: radiusForNode(node, compact),
		};
	});

	// Place newly seeded ghost nodes beside their linked real nodes so they fan out near their cluster.
	if (anchors.size >= 2) {
		const byId = new Map(seeded.map((n) => [n.id, n]));
		const adj = new Map<string, SimNode[]>();
		for (const edge of edges) {
			const a = byId.get(edge.source);
			const b = byId.get(edge.target);
			if (!a || !b) continue;
			if (a.ghost && !b.ghost) {
				const list = adj.get(a.id) ?? [];
				list.push(b);
				adj.set(a.id, list);
			} else if (b.ghost && !a.ghost) {
				const list = adj.get(b.id) ?? [];
				list.push(a);
				adj.set(b.id, list);
			}
		}
		for (let i = 0; i < seeded.length; i++) {
			const node = seeded[i]!;
			if (!node.ghost || prevMap.has(node.id)) continue;
			const peers = adj.get(node.id);
			if (!peers || peers.length === 0) continue;
			let px = 0;
			let py = 0;
			for (const p of peers) {
				px += p.x;
				py += p.y;
			}
			px /= peers.length;
			py /= peers.length;
			const len = Math.hypot(px, py) || 1;
			const jitterAngle = (i * goldenAngle) % (Math.PI * 2);
			node.x = px + (px / len) * 28 + Math.cos(jitterAngle) * 32;
			node.y = py + (py / len) * 28 + Math.sin(jitterAngle) * 32;
		}
	}

	return seeded;
}

function stepSimulation(
	nodes: SimNode[],
	edges: readonly { source: string; target: string; crossSpace: boolean }[],
	alpha: number,
	repel: number,
	linkDist: number,
	pinnedId: string | null,
	anchors: ReadonlyMap<string, SpaceAnchor>,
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
				dx = (Math.random() - 0.5) * 2;
				dy = (Math.random() - 0.5) * 2;
				distSq = dx * dx + dy * dy;
			}
			if (distSq > 420_000) continue;
			const dist = Math.sqrt(distSq);
			const minDist = a.radius + b.radius + 16;
			const force =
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
		const stiffness = edge.crossSpace && hasAnchors ? 0.018 : 0.05;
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
		const anchor = !node.ghost ? anchors.get(node.space) : undefined;
		if (anchor) {
			const g = 0.032 * alpha;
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

function overlapArea(a: Rect, b: Rect): number {
	const ox = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
	if (ox <= 0) return 0;
	const oy = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
	if (oy <= 0) return 0;
	return ox * oy;
}

function totalOverlap(rect: Rect, placed: readonly Rect[]): number {
	let sum = 0;
	for (const other of placed) {
		sum += overlapArea(rect, other);
	}
	return sum;
}

function drawRoundedRect(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	w: number,
	h: number,
	r: number,
) {
	const rad = Math.min(r, w / 2, h / 2);
	ctx.beginPath();
	ctx.moveTo(x + rad, y);
	ctx.lineTo(x + w - rad, y);
	ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
	ctx.lineTo(x + w, y + h - rad);
	ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
	ctx.lineTo(x + rad, y + h);
	ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
	ctx.lineTo(x, y + rad);
	ctx.quadraticCurveTo(x, y, x + rad, y);
	ctx.closePath();
}

export function GraphCanvas({
	apiOverride,
	revisionOverride,
	spaceOverride,
	includeConnectedOverride,
	centerNoteId,
	depth = 1,
	compact = false,
	onOpenNote,
	onCreateGhost,
}: {
	readonly apiOverride?: VaultApiHeld;
	readonly revisionOverride?: number;
	readonly spaceOverride?: string;
	readonly includeConnectedOverride?: boolean;
	readonly centerNoteId?: string;
	readonly depth?: number;
	readonly compact?: boolean;
	readonly onOpenNote: (noteId: string) => void;
	readonly onCreateGhost?: (label: string) => void;
}) {
	const vaultCtx = useOptionalVault();
	const api = apiOverride ?? vaultCtx?.api;
	const revision = revisionOverride ?? vaultCtx?.revision ?? 0;
	const space =
		spaceOverride !== undefined
			? spaceOverride
			: centerNoteId
				? undefined
				: vaultCtx?.spaceFilter;
	const includeConnected =
		includeConnectedOverride ?? vaultCtx?.includeConnected ?? true;
	const tagFilter = compact ? undefined : vaultCtx?.tagFilter;
	const typeFilter = compact ? undefined : vaultCtx?.typeFilter;

	const { overlap } = useAction(api);

	const [data, setData] = useState<GraphData | null>(null);
	const [loading, setLoading] = useState(true);
	const [controlsOpen, setControlsOpen] = useState(false);
	const [colorMode, setColorMode] = useState<ColorMode>("space");
	const [groupByPlace, setGroupByPlace] = useState(true);
	const [includeGhosts, setIncludeGhosts] = useState(true);
	const [includeOrphans, setIncludeOrphans] = useState(true);
	const [showLabels, setShowLabels] = useState(true);
	const [showArrows, setShowArrows] = useState(false);
	const [repel, setRepel] = useState(compact ? 950 : 2100);
	const [linkDist, setLinkDist] = useState(compact ? 68 : 105);
	const [highlightQuery, setHighlightQuery] = useState("");

	const containerRef = useRef<HTMLDivElement | null>(null);
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const simNodesRef = useRef<SimNode[]>([]);
	const edgesRef = useRef<GraphData["edges"]>([]);
	const anchorsRef = useRef<ReadonlyMap<string, SpaceAnchor>>(new Map());
	const territoryHitsRef = useRef<TerritoryHit[]>([]);
	const prevGroupByPlaceRef = useRef(groupByPlace);
	const cameraRef = useRef<Camera>({ x: 0, y: 0, zoom: compact ? 0.92 : 1 });
	const alphaRef = useRef(1);
	const hoveredIdRef = useRef<string | null>(null);
	const draggedIdRef = useRef<string | null>(null);
	const panningRef = useRef<{
		startX: number;
		startY: number;
		camX: number;
		camY: number;
		moved: boolean;
	} | null>(null);
	const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);
	const pausedRef = useRef(false);
	const drawRequestedRef = useRef(true);

	const reducedMotion = useMemo(
		() =>
			typeof window !== "undefined" &&
			window.matchMedia("(prefers-reduced-motion: reduce)").matches,
		[],
	);

	const ctxSpaceColors = vaultCtx?.spaceColors;
	const spaceColors = useMemo<ReadonlyMap<string, string>>(() => {
		if (ctxSpaceColors && ctxSpaceColors.size > 1) {
			return ctxSpaceColors;
		}
		const counts = new Map<string, { name: string; count: number }>();
		for (const node of data?.nodes ?? []) {
			if (node.ghost) continue;
			const prev = counts.get(node.space);
			if (prev) prev.count += 1;
			else counts.set(node.space, { name: node.spaceName, count: 1 });
		}
		const ordered = [...counts.entries()]
			.sort(
				(a, b) => b[1].count - a[1].count || a[1].name.localeCompare(b[1].name),
			)
			.map(([id]) => id);
		return buildSpaceColorMap(ordered);
	}, [ctxSpaceColors, data?.nodes]);

	const spaceAnchors = useMemo(
		() =>
			buildSpaceAnchors(
				data?.nodes ?? [],
				groupByPlace && !compact && !centerNoteId,
			),
		[centerNoteId, compact, data?.nodes, groupByPlace],
	);

	useEffect(() => {
		anchorsRef.current = spaceAnchors;
	}, [spaceAnchors]);

	// Fetch graph data whenever revision or filters change
	useEffect(() => {
		if (!api) return;
		let cancelled = false;
		void overlap(async (ctx) => {
			try {
				const res = await api.plain.graph(
					{
						...(space !== undefined ? { space } : {}),
						includeConnected,
						...(centerNoteId ? { centerNoteId, depth } : {}),
						includeGhosts,
						includeOrphans,
						...(tagFilter ? { tag: tagFilter } : {}),
						...(typeFilter ? { noteType: typeFilter } : {}),
					},
					ctx,
				);
				if (cancelled) return;
				setData(res);
				setLoading(false);
			} catch {
				if (!cancelled) setLoading(false);
			}
		});
		return () => {
			cancelled = true;
		};
	}, [
		api,
		centerNoteId,
		depth,
		includeConnected,
		includeGhosts,
		includeOrphans,
		overlap,
		revision,
		space,
		tagFilter,
		typeFilter,
	]);

	const fitToView = useCallback(() => {
		const nodes = simNodesRef.current;
		const canvas = canvasRef.current;
		if (!canvas || nodes.length === 0) {
			cameraRef.current = { x: 0, y: 0, zoom: 1 };
			drawRequestedRef.current = true;
			return;
		}
		const hasTerritories = anchorsRef.current.size >= 2;
		const padExtra = hasTerritories ? 48 : 0;
		let minX = Infinity;
		let maxX = -Infinity;
		let minY = Infinity;
		let maxY = -Infinity;
		for (const node of nodes) {
			minX = Math.min(minX, node.x - node.radius - padExtra);
			maxX = Math.max(maxX, node.x + node.radius + padExtra);
			minY = Math.min(minY, node.y - node.radius - padExtra);
			maxY = Math.max(maxY, node.y + node.radius + padExtra);
		}
		const pad = compact ? 36 : 90;
		const w = Math.max(1, canvas.clientWidth - pad * 2);
		const h = Math.max(1, canvas.clientHeight - pad * 2);
		const spanX = Math.max(60, maxX - minX);
		const spanY = Math.max(60, maxY - minY);
		const zoom = Math.max(0.22, Math.min(1.65, Math.min(w / spanX, h / spanY)));
		cameraRef.current = {
			x: -(minX + maxX) / 2,
			y: -(minY + maxY) / 2,
			zoom,
		};
		drawRequestedRef.current = true;
	}, [compact]);

	// Re-seed physics when data or grouping mode updates
	useEffect(() => {
		if (!data) return;
		const groupChanged = prevGroupByPlaceRef.current !== groupByPlace;
		prevGroupByPlaceRef.current = groupByPlace;
		const prevMap = groupChanged
			? new Map<string, SimNode>()
			: new Map(simNodesRef.current.map((n) => [n.id, n]));
		const nextNodes = seedSimNodes(
			data.nodes,
			prevMap,
			compact,
			spaceAnchors,
			data.edges,
		);
		simNodesRef.current = nextNodes;
		edgesRef.current = data.edges;
		anchorsRef.current = spaceAnchors;
		const preTicks = reducedMotion ? 180 : compact ? 65 : 75;
		let a = 1;
		for (let i = 0; i < preTicks; i++) {
			stepSimulation(
				nextNodes,
				data.edges,
				a,
				repel,
				linkDist,
				null,
				spaceAnchors,
			);
			a *= 0.985;
		}
		alphaRef.current = reducedMotion ? 0 : 0.42;
		fitToView();
	}, [
		compact,
		data,
		fitToView,
		groupByPlace,
		linkDist,
		reducedMotion,
		repel,
		spaceAnchors,
	]);

	// Pause background simulation when off-screen via contentvisibilityautostatechange
	useEffect(() => {
		const el = containerRef.current;
		if (!el) return;
		const onAutoState = (event: Event) => {
			const skipped = Boolean((event as { skipped?: boolean }).skipped);
			pausedRef.current = skipped;
			if (!skipped) drawRequestedRef.current = true;
		};
		el.addEventListener("contentvisibilityautostatechange", onAutoState);
		return () => {
			el.removeEventListener("contentvisibilityautostatechange", onAutoState);
		};
	}, []);

	// Animation & render loop
	useEffect(() => {
		let raf = 0;

		const renderFrame = () => {
			raf = requestAnimationFrame(renderFrame);
			if (pausedRef.current) return;

			const canvas = canvasRef.current;
			if (!canvas) return;
			const rect = canvas.getBoundingClientRect();
			if (rect.width < 10 || rect.height < 10) return;

			const dpr = Math.min(window.devicePixelRatio || 1, 2);
			const targetW = Math.round(rect.width * dpr);
			const targetH = Math.round(rect.height * dpr);
			if (canvas.width !== targetW || canvas.height !== targetH) {
				canvas.width = targetW;
				canvas.height = targetH;
				drawRequestedRef.current = true;
			}

			const nodes = simNodesRef.current;
			const edges = edgesRef.current;
			const anchors = anchorsRef.current;

			if (
				!reducedMotion &&
				(alphaRef.current > 0.008 || draggedIdRef.current)
			) {
				stepSimulation(
					nodes,
					edges,
					Math.max(alphaRef.current, draggedIdRef.current ? 0.14 : 0),
					repel,
					linkDist,
					draggedIdRef.current,
					anchors,
				);
				alphaRef.current *= 0.986;
				drawRequestedRef.current = true;
			}

			if (!drawRequestedRef.current) return;
			drawRequestedRef.current = false;

			const ctx = canvas.getContext("2d");
			if (!ctx) return;
			ctx.save();
			ctx.scale(dpr, dpr);

			const computed = getComputedStyle(canvas);
			const textColor = resolveCssColor(
				computed,
				"var(--semantic-color-text-primary)",
			);
			const mutedColor = resolveCssColor(
				computed,
				"var(--semantic-color-text-secondary)",
			);
			const borderColor = resolveCssColor(
				computed,
				"var(--semantic-color-border-primary)",
			);
			const surfaceColor = resolveCssColor(
				computed,
				"var(--semantic-color-background-surface)",
			);

			ctx.clearRect(0, 0, rect.width, rect.height);

			const cam = cameraRef.current;
			const cx = rect.width / 2;
			const cy = rect.height / 2;
			ctx.translate(cx, cy);
			ctx.scale(cam.zoom, cam.zoom);
			ctx.translate(cam.x, cam.y);

			const byId = new Map<string, SimNode>();
			for (const node of nodes) byId.set(node.id, node);

			const hoveredId = hoveredIdRef.current;
			const hoveredNode = hoveredId ? byId.get(hoveredId) : undefined;
			const neighbors = new Set<string>();
			const neighborSpaces = new Set<string>();
			if (hoveredId) {
				neighbors.add(hoveredId);
				if (hoveredNode && !hoveredNode.ghost) {
					neighborSpaces.add(hoveredNode.space);
				}
				for (const e of edges) {
					if (e.source === hoveredId) {
						neighbors.add(e.target);
						const tgt = byId.get(e.target);
						if (tgt && !tgt.ghost) neighborSpaces.add(tgt.space);
					}
					if (e.target === hoveredId) {
						neighbors.add(e.source);
						const src = byId.get(e.source);
						if (src && !src.ghost) neighborSpaces.add(src.space);
					}
				}
			}

			const q = highlightQuery.trim().toLowerCase();
			const matchedIds = new Set<string>();
			if (q) {
				for (const node of nodes) {
					if (
						node.label.toLowerCase().includes(q) ||
						node.path.toLowerCase().includes(q) ||
						node.spaceName.toLowerCase().includes(q) ||
						node.tags.some((tg) => tg.includes(q))
					) {
						matchedIds.add(node.id);
					}
				}
			}

			// Draw labeled Place territory halos behind edges and nodes
			const nextTerritoryHits: TerritoryHit[] = [];
			if (anchors.size >= 2 && !compact && !centerNoteId) {
				const bySpace = new Map<string, SimNode[]>();
				for (const node of nodes) {
					if (node.ghost) continue;
					const list = bySpace.get(node.space);
					if (list) list.push(node);
					else bySpace.set(node.space, [node]);
				}

				const titleFont = Math.max(
					10.5,
					Math.min(14, 12.5 / Math.sqrt(cam.zoom)),
				);
				for (const [spaceId, list] of bySpace) {
					const anchor = anchors.get(spaceId);
					if (!anchor || list.length === 0) continue;
					const sampleNodes =
						list.length > 1
							? list.filter((n) => n.id !== draggedIdRef.current)
							: list;
					let sx = 0;
					let sy = 0;
					for (const n of sampleNodes) {
						sx += n.x;
						sy += n.y;
					}
					const mcx = sx / sampleNodes.length;
					const mcy = sy / sampleNodes.length;
					let maxD = 0;
					for (const n of sampleNodes) {
						const d = Math.hypot(n.x - mcx, n.y - mcy) + n.radius;
						if (d > maxD) maxD = d;
					}
					const r = Math.max(46, maxD + 26);
					const accent = resolveCssColor(
						computed,
						colorForSpace(spaceId, spaceColors),
						"var(--semantic-color-text-link)",
					);
					const isHoverSpace =
						hoveredNode !== undefined &&
						!hoveredNode.ghost &&
						hoveredNode.space === spaceId;
					const hasHoverNeighbor = neighborSpaces.has(spaceId);
					const fillAlpha = isHoverSpace
						? 0.09
						: hoveredNode
							? hasHoverNeighbor
								? 0.055
								: 0.02
							: 0.055;
					const ringAlpha = isHoverSpace
						? 0.42
						: hoveredNode
							? hasHoverNeighbor
								? 0.24
								: 0.08
							: 0.22;

					ctx.save();
					ctx.beginPath();
					ctx.arc(mcx, mcy, r, 0, Math.PI * 2);
					ctx.globalAlpha = fillAlpha;
					ctx.fillStyle = accent;
					ctx.fill();
					ctx.globalAlpha = ringAlpha;
					ctx.setLineDash([5 / cam.zoom, 5 / cam.zoom]);
					ctx.strokeStyle = accent;
					ctx.lineWidth = 1.25 / cam.zoom;
					ctx.stroke();

					// Territory label at the crown
					ctx.setLineDash([]);
					ctx.font = `600 ${titleFont}px system-ui, -apple-system, sans-serif`;
					const labelText = anchor.name;
					const countText = ` ${anchor.count}`;
					const labelW = ctx.measureText(labelText).width;
					ctx.font = `500 ${titleFont * 0.88}px system-ui, -apple-system, sans-serif`;
					const countW = ctx.measureText(countText).width;
					const totalW = labelW + countW;
					const ly = mcy - r - 10 / cam.zoom;

					ctx.textAlign = "left";
					ctx.textBaseline = "bottom";
					ctx.globalAlpha =
						isHoverSpace || !hoveredNode ? 0.92 : hasHoverNeighbor ? 0.78 : 0.3;
					ctx.font = `600 ${titleFont}px system-ui, -apple-system, sans-serif`;
					ctx.fillStyle = accent;
					ctx.fillText(labelText, mcx - totalW / 2, ly);
					ctx.globalAlpha *= 0.7;
					ctx.font = `500 ${titleFont * 0.88}px system-ui, -apple-system, sans-serif`;
					ctx.fillStyle = mutedColor;
					ctx.fillText(countText, mcx - totalW / 2 + labelW, ly);
					ctx.restore();

					if (vaultCtx) {
						const padHit = 5 / cam.zoom;
						nextTerritoryHits.push({
							space: spaceId,
							x1: mcx - totalW / 2 - padHit,
							y1: ly - titleFont - padHit,
							x2: mcx + totalW / 2 + padHit,
							y2: ly + padHit,
						});
					}
				}
			}
			territoryHitsRef.current = nextTerritoryHits;

			// Draw edges
			for (const edge of edges) {
				const a = byId.get(edge.source);
				const b = byId.get(edge.target);
				if (!a || !b) continue;

				const highlighted =
					hoveredId !== null &&
					(edge.source === hoveredId || edge.target === hoveredId);
				const dimmed =
					(hoveredId !== null && !highlighted) ||
					(q.length > 0 && !matchedIds.has(a.id) && !matchedIds.has(b.id));

				ctx.save();
				ctx.beginPath();
				ctx.moveTo(a.x, a.y);
				ctx.lineTo(b.x, b.y);
				if (edge.crossSpace) {
					ctx.setLineDash([4 / cam.zoom, 4 / cam.zoom]);
				}
				const edgeAccent = resolveCssColor(
					computed,
					nodeColor(a, colorMode, spaceColors),
					"var(--semantic-color-text-link)",
				);
				ctx.strokeStyle = highlighted ? edgeAccent : borderColor;
				ctx.globalAlpha = dimmed ? 0.12 : highlighted ? 0.85 : 0.42;
				ctx.lineWidth = (highlighted ? 1.8 : 1) / cam.zoom;
				ctx.stroke();

				if (showArrows && !dimmed) {
					const angle = Math.atan2(b.y - a.y, b.x - a.x);
					const tipX = b.x - Math.cos(angle) * (b.radius + 3);
					const tipY = b.y - Math.sin(angle) * (b.radius + 3);
					const head = 6 / cam.zoom;
					ctx.setLineDash([]);
					ctx.beginPath();
					ctx.moveTo(tipX, tipY);
					ctx.lineTo(
						tipX - head * Math.cos(angle - Math.PI / 6),
						tipY - head * Math.sin(angle - Math.PI / 6),
					);
					ctx.lineTo(
						tipX - head * Math.cos(angle + Math.PI / 6),
						tipY - head * Math.sin(angle + Math.PI / 6),
					);
					ctx.closePath();
					ctx.fillStyle = highlighted ? edgeAccent : borderColor;
					ctx.fill();
				}
				ctx.restore();
			}

			// Draw nodes
			for (const node of nodes) {
				const isHovered = node.id === hoveredId;
				const isNeighbor = hoveredId !== null && neighbors.has(node.id);
				const isMatched = q.length > 0 && matchedIds.has(node.id);
				const dimmed =
					(hoveredId !== null && !isNeighbor) || (q.length > 0 && !isMatched);
				const color = resolveCssColor(
					computed,
					nodeColor(node, colorMode, spaceColors),
					"var(--semantic-color-text-link)",
				);

				const baseAlpha = dimmed
					? 0.16
					: !node.inFocus && space !== undefined && !centerNoteId
						? 0.72
						: 1;
				ctx.save();
				ctx.globalAlpha = baseAlpha;

				const shouldGlow =
					!node.ghost &&
					!dimmed &&
					(isHovered ||
						isMatched ||
						node.pinned ||
						node.id === centerNoteId ||
						node.degree >= 3);
				if (shouldGlow) {
					const auraR = node.radius * (isHovered ? 3.2 : 2.35);
					const grad = ctx.createRadialGradient(
						node.x,
						node.y,
						node.radius * 0.4,
						node.x,
						node.y,
						auraR,
					);
					grad.addColorStop(0, color);
					grad.addColorStop(1, "transparent");
					ctx.save();
					ctx.globalAlpha = baseAlpha * 0.32;
					ctx.fillStyle = grad;
					ctx.beginPath();
					ctx.arc(node.x, node.y, auraR, 0, Math.PI * 2);
					ctx.fill();
					ctx.restore();
				}

				ctx.beginPath();
				ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
				if (node.ghost) {
					ctx.setLineDash([3 / cam.zoom, 3 / cam.zoom]);
					ctx.strokeStyle = mutedColor;
					ctx.lineWidth = 1.4 / cam.zoom;
					ctx.stroke();
				} else {
					ctx.fillStyle = color;
					ctx.fill();
					if (isHovered || node.id === centerNoteId || isMatched) {
						ctx.strokeStyle = textColor;
						ctx.lineWidth = 2 / cam.zoom;
						ctx.stroke();
					}
				}
				ctx.restore();
			}

			// Draw labels in priority order with collision nudging and Place hover badges
			if (showLabels) {
				const fontSize = Math.max(
					9.5,
					Math.min(13, 11.5 / Math.sqrt(cam.zoom)),
				);
				const subFontSize = Math.max(8.5, fontSize * 0.84);
				const placedBoxes: Rect[] = [];

				const candidates: { node: SimNode; priority: number }[] = [];
				for (const node of nodes) {
					const isHovered = node.id === hoveredId;
					const isNeighbor = hoveredId !== null && neighbors.has(node.id);
					const isMatched = q.length > 0 && matchedIds.has(node.id);
					const showByZoom =
						compact ||
						cam.zoom >= 0.78 ||
						node.degree >= 2 ||
						node.pinned ||
						nodes.length <= 28;
					if (!isHovered && !isNeighbor && !isMatched && !showByZoom) continue;
					const dimmed =
						(hoveredId !== null && !isNeighbor) || (q.length > 0 && !isMatched);
					if (dimmed && !isHovered) continue;

					const priority = isHovered
						? 0
						: isMatched
							? 1
							: isNeighbor && !node.ghost
								? 2
								: isNeighbor
									? 3
									: 4;
					candidates.push({ node, priority });
				}
				candidates.sort(
					(a, b) => a.priority - b.priority || b.node.degree - a.node.degree,
				);

				for (const { node, priority } of candidates) {
					const isHovered = node.id === hoveredId;
					const isNeighbor = hoveredId !== null && neighbors.has(node.id);
					const isMatched = q.length > 0 && matchedIds.has(node.id);
					const label =
						node.label.length > 28 ? `${node.label.slice(0, 27)}…` : node.label;
					const labelFont = `${isHovered ? 600 : 500} ${fontSize}px system-ui, -apple-system, sans-serif`;
					ctx.font = labelFont;
					const labelW = ctx.measureText(label).width;

					if (isHovered) {
						const gap = 5 / cam.zoom;
						const labelY = node.y + node.radius + gap;
						const badgeText = node.ghost
							? "Unresolved · click to create"
							: node.spaceName;
						const accent = resolveCssColor(
							computed,
							node.ghost
								? "var(--semantic-color-text-secondary)"
								: colorForSpace(node.space, spaceColors),
							"var(--semantic-color-text-link)",
						);

						ctx.save();
						ctx.font = labelFont;
						ctx.textAlign = "center";
						ctx.textBaseline = "top";
						ctx.globalAlpha = 1;
						ctx.fillStyle = node.ghost ? mutedColor : textColor;
						ctx.fillText(label, node.x, labelY);

						// Place badge pill beneath hovered node label
						const badgeFont = `600 ${subFontSize}px system-ui, -apple-system, sans-serif`;
						ctx.font = badgeFont;
						const textW = ctx.measureText(badgeText).width;
						const dotR = node.ghost ? 0 : subFontSize * 0.28;
						const dotGap = node.ghost ? 0 : 4.5 / cam.zoom;
						const padX = 7 / cam.zoom;
						const padY = 3 / cam.zoom;
						const pillW =
							textW + padX * 2 + (node.ghost ? 0 : dotR * 2 + dotGap);
						const pillH = subFontSize + padY * 2;
						const pillX = node.x - pillW / 2;
						const pillY = labelY + fontSize + 3.5 / cam.zoom;

						drawRoundedRect(ctx, pillX, pillY, pillW, pillH, pillH / 2);
						ctx.globalAlpha = 0.94;
						ctx.fillStyle = surfaceColor;
						ctx.fill();
						ctx.globalAlpha = node.ghost ? 0.1 : 0.16;
						ctx.fillStyle = accent;
						ctx.fill();
						ctx.globalAlpha = node.ghost ? 0.35 : 0.55;
						ctx.lineWidth = 1 / cam.zoom;
						ctx.strokeStyle = accent;
						ctx.stroke();

						ctx.globalAlpha = 1;
						let tx = pillX + padX;
						if (!node.ghost) {
							ctx.beginPath();
							ctx.arc(tx + dotR, pillY + pillH / 2, dotR, 0, Math.PI * 2);
							ctx.fillStyle = accent;
							ctx.fill();
							tx += dotR * 2 + dotGap;
						}
						ctx.font = badgeFont;
						ctx.textAlign = "left";
						ctx.textBaseline = "middle";
						ctx.fillStyle = node.ghost ? mutedColor : textColor;
						ctx.fillText(badgeText, tx, pillY + pillH / 2);
						ctx.restore();

						const x1 = Math.min(node.x - labelW / 2, pillX) - 2 / cam.zoom;
						const x2 =
							Math.max(node.x + labelW / 2, pillX + pillW) + 2 / cam.zoom;
						placedBoxes.push({
							x1,
							y1: labelY - 1 / cam.zoom,
							x2,
							y2: pillY + pillH + 2 / cam.zoom,
						});
						continue;
					}

					const showCrossSpaceSub =
						Boolean(hoveredNode) &&
						isNeighbor &&
						!node.ghost &&
						hoveredNode !== undefined &&
						!hoveredNode.ghost &&
						node.space !== hoveredNode.space;
					let subW = 0;
					if (showCrossSpaceSub) {
						ctx.font = `500 ${subFontSize}px system-ui, -apple-system, sans-serif`;
						subW = ctx.measureText(node.spaceName).width;
					}
					const boxW = Math.max(labelW, subW) + 4 / cam.zoom;
					const boxH =
						fontSize +
						(showCrossSpaceSub ? subFontSize + 2 / cam.zoom : 0) +
						2 / cam.zoom;

					const gap = 4 / cam.zoom;
					const step = fontSize + 4 / cam.zoom;
					const baseX = node.x;
					const baseY = node.y + node.radius + gap;
					const aboveY = node.y - node.radius - gap - boxH;
					const offsets: { x: number; y: number }[] = [
						{ x: baseX, y: baseY },
						{ x: baseX, y: aboveY },
						{ x: baseX, y: baseY + step },
						{ x: baseX, y: aboveY - step },
						{ x: baseX, y: baseY + step * 2 },
						{ x: baseX, y: aboveY - step * 2 },
					];
					if (hoveredNode && isNeighbor) {
						const vx = node.x - hoveredNode.x;
						const vy = node.y - hoveredNode.y;
						const vl = Math.hypot(vx, vy) || 1;
						const push = Math.max(18, step * 1.4);
						offsets.push(
							{ x: baseX + (vx / vl) * push, y: baseY + (vy / vl) * push },
							{
								x: baseX + (vx / vl) * push * 1.6,
								y: baseY + (vy / vl) * push * 1.6,
							},
						);
					}

					let chosenRect: Rect | null = null;
					let bestX = baseX;
					let bestY = baseY;
					let bestScore = Infinity;

					for (const cand of offsets) {
						const r: Rect = {
							x1: cand.x - boxW / 2,
							y1: cand.y,
							x2: cand.x + boxW / 2,
							y2: cand.y + boxH,
						};
						const score = totalOverlap(r, placedBoxes);
						if (score < bestScore) {
							bestScore = score;
							chosenRect = r;
							bestX = cand.x;
							bestY = cand.y;
							if (score === 0) break;
						}
					}

					if (!chosenRect) continue;
					if (bestScore > 0 && priority >= 4) continue;

					placedBoxes.push(chosenRect);
					ctx.save();
					ctx.globalAlpha = isMatched ? 1 : node.ghost ? 0.65 : 0.88;
					ctx.textAlign = "center";
					ctx.textBaseline = "top";
					ctx.font = labelFont;
					ctx.fillStyle = node.ghost ? mutedColor : textColor;
					ctx.fillText(label, bestX, bestY);

					if (showCrossSpaceSub) {
						ctx.globalAlpha = 0.72;
						ctx.font = `500 ${subFontSize}px system-ui, -apple-system, sans-serif`;
						ctx.fillStyle = mutedColor;
						ctx.fillText(
							node.spaceName,
							bestX,
							bestY + fontSize + 1 / cam.zoom,
						);
					}
					ctx.restore();
				}
			}

			ctx.restore();
		};

		raf = requestAnimationFrame(renderFrame);
		return () => cancelAnimationFrame(raf);
	}, [
		centerNoteId,
		colorMode,
		compact,
		highlightQuery,
		linkDist,
		reducedMotion,
		repel,
		showArrows,
		showLabels,
		space,
		spaceColors,
		vaultCtx,
	]);

	// Redraw when visual options change
	useEffect(() => {
		drawRequestedRef.current = true;
	}, [colorMode, groupByPlace, highlightQuery, showArrows, showLabels]);

	const screenToWorld = (clientX: number, clientY: number) => {
		const canvas = canvasRef.current;
		if (!canvas) return { x: 0, y: 0 };
		const rect = canvas.getBoundingClientRect();
		const cam = cameraRef.current;
		return {
			x: (clientX - rect.left - rect.width / 2) / cam.zoom - cam.x,
			y: (clientY - rect.top - rect.height / 2) / cam.zoom - cam.y,
		};
	};

	const hitTestNode = (worldX: number, worldY: number): SimNode | null => {
		const nodes = simNodesRef.current;
		const hitPad = 6 / cameraRef.current.zoom;
		for (let i = nodes.length - 1; i >= 0; i--) {
			const node = nodes[i]!;
			const dx = worldX - node.x;
			const dy = worldY - node.y;
			const r = node.radius + hitPad;
			if (dx * dx + dy * dy <= r * r) return node;
		}
		return null;
	};

	const hitTestTerritory = (worldX: number, worldY: number): string | null => {
		for (const hit of territoryHitsRef.current) {
			if (
				worldX >= hit.x1 &&
				worldX <= hit.x2 &&
				worldY >= hit.y1 &&
				worldY <= hit.y2
			) {
				return hit.space;
			}
		}
		return null;
	};

	const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
		const world = screenToWorld(e.clientX, e.clientY);
		pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
		const hit = hitTestNode(world.x, world.y);
		e.currentTarget.setPointerCapture(e.pointerId);
		if (hit) {
			draggedIdRef.current = hit.id;
			hoveredIdRef.current = hit.id;
			alphaRef.current = Math.max(alphaRef.current, 0.25);
			drawRequestedRef.current = true;
		} else {
			panningRef.current = {
				startX: e.clientX,
				startY: e.clientY,
				camX: cameraRef.current.x,
				camY: cameraRef.current.y,
				moved: false,
			};
		}
	};

	const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
		const world = screenToWorld(e.clientX, e.clientY);
		if (draggedIdRef.current) {
			const node = simNodesRef.current.find(
				(n) => n.id === draggedIdRef.current,
			);
			if (node) {
				node.x = world.x;
				node.y = world.y;
				drawRequestedRef.current = true;
			}
			return;
		}
		if (panningRef.current) {
			const dx = e.clientX - panningRef.current.startX;
			const dy = e.clientY - panningRef.current.startY;
			if (Math.abs(dx) > 3 || Math.abs(dy) > 3) panningRef.current.moved = true;
			cameraRef.current = {
				...cameraRef.current,
				x: panningRef.current.camX + dx / cameraRef.current.zoom,
				y: panningRef.current.camY + dy / cameraRef.current.zoom,
			};
			drawRequestedRef.current = true;
			return;
		}
		const hit = hitTestNode(world.x, world.y);
		const nextHover = hit?.id ?? null;
		const hitTerritory = nextHover ? null : hitTestTerritory(world.x, world.y);
		if (canvasRef.current) {
			canvasRef.current.style.cursor =
				nextHover || hitTerritory !== null ? "pointer" : "grab";
		}
		if (nextHover !== hoveredIdRef.current) {
			hoveredIdRef.current = nextHover;
			drawRequestedRef.current = true;
		}
	};

	const handlePointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
		const start = pointerDownPosRef.current;
		const dist = start
			? Math.hypot(e.clientX - start.x, e.clientY - start.y)
			: 999;

		if (draggedIdRef.current) {
			const clickedId = draggedIdRef.current;
			draggedIdRef.current = null;
			if (dist < 6) {
				const node = simNodesRef.current.find((n) => n.id === clickedId);
				if (node) {
					if (node.ghost) {
						onCreateGhost?.(node.label);
					} else {
						onOpenNote(node.id);
					}
				}
			}
		} else if (dist < 6 && vaultCtx) {
			const world = screenToWorld(e.clientX, e.clientY);
			const hitSpace = hitTestTerritory(world.x, world.y);
			if (hitSpace !== null) {
				vaultCtx.setSpaceFilter(hitSpace);
			}
		}
		panningRef.current = null;
		pointerDownPosRef.current = null;
	};

	// Attach non-passive wheel listener so zoom never scrolls the host page
	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const onWheel = (e: WheelEvent) => {
			e.preventDefault();
			const rect = canvas.getBoundingClientRect();
			const cam = cameraRef.current;
			const factor = e.deltaY < 0 ? 1.12 : 0.89;
			const nextZoom = Math.max(0.18, Math.min(3.5, cam.zoom * factor));
			const mx = e.clientX - rect.left - rect.width / 2;
			const my = e.clientY - rect.top - rect.height / 2;
			const wx = mx / cam.zoom - cam.x;
			const wy = my / cam.zoom - cam.y;
			cameraRef.current = {
				x: mx / nextZoom - wx,
				y: my / nextZoom - wy,
				zoom: nextZoom,
			};
			drawRequestedRef.current = true;
		};
		canvas.addEventListener("wheel", onWheel, { passive: false });
		return () => canvas.removeEventListener("wheel", onWheel);
	}, []);

	const legendItems = useMemo(() => {
		if (!data || compact) return [];
		const map = new Map<
			string,
			{ space: string; label: string; color: string; count: number }
		>();
		for (const node of data.nodes) {
			if (node.ghost) continue;
			const key =
				colorMode === "space"
					? node.space
					: colorMode === "type"
						? node.noteType || "untyped"
						: node.tags[0] || "untagged";
			const label =
				colorMode === "space"
					? node.spaceName
					: colorMode === "type"
						? node.noteType || "untyped"
						: node.tags[0]
							? `#${node.tags[0]}`
							: "untagged";
			const prev = map.get(key);
			if (prev) prev.count += 1;
			else {
				map.set(key, {
					space: node.space,
					label,
					color: nodeColor(node, colorMode, spaceColors),
					count: 1,
				});
			}
		}
		return [...map.values()].sort((a, b) => b.count - a.count).slice(0, 7);
	}, [colorMode, compact, data, spaceColors]);

	const isEmpty = !loading && data && data.nodes.length === 0;

	return (
		<div
			className={compact ? styles["graphCompactWrap"] : styles["graphStage"]}
			ref={containerRef}
		>
			<canvas
				aria-label="Knowledge graph"
				className={styles["graphCanvas"]}
				onDoubleClick={fitToView}
				onPointerDown={handlePointerDown}
				onPointerLeave={() => {
					hoveredIdRef.current = null;
					drawRequestedRef.current = true;
				}}
				onPointerMove={handlePointerMove}
				onPointerUp={handlePointerUp}
				ref={canvasRef}
			/>

			{isEmpty ? (
				<div className={styles["graphEmpty"]}>
					<div className={styles["graphEmptyIcon"]}>
						<LanIcon />
					</div>
					<div className={styles["graphEmptyTitle"]}>
						{compact ? "No connected notes yet" : "Your Vault graph is empty"}
					</div>
					{!compact && vaultCtx ? (
						<div className={styles["graphEmptyActions"]}>
							<button
								className={styles["primaryBtn"]}
								onClick={() =>
									vaultCtx.openNewNoteModal({
										initialPath: "index.md",
										initialTitle: "Vault Index",
									})
								}
								type="button"
							>
								<AddIcon />
								<span>Create first note</span>
							</button>
							<button
								className={styles["secondaryBtn"]}
								onClick={() => void vaultCtx.openTodayDaily()}
								type="button"
							>
								<CalendarMonthIcon />
								<span>Today&apos;s daily note</span>
							</button>
						</div>
					) : null}
				</div>
			) : null}

			{/* Top-right floating toolbar (full graph only) */}
			{!compact ? (
				<div className={styles["graphControlsAnchor"]}>
					<div className={styles["graphFloatingBar"]}>
						<input
							aria-label="Highlight nodes"
							className={styles["graphSearchInput"]}
							onChange={(e) => setHighlightQuery(e.target.value)}
							placeholder="Spotlight…"
							type="search"
							value={highlightQuery}
						/>
						<button
							aria-label="Fit graph to view"
							className={styles["iconBtn"]}
							onClick={fitToView}
							title="Fit graph"
							type="button"
						>
							<CompressIcon />
						</button>
						<button
							aria-label="Reheat graph physics"
							className={styles["iconBtn"]}
							onClick={() => {
								alphaRef.current = 0.85;
								drawRequestedRef.current = true;
							}}
							title="Reheat layout"
							type="button"
						>
							<RefreshIcon />
						</button>
						<button
							aria-expanded={controlsOpen}
							aria-label="Graph display controls"
							className={styles["iconBtn"]}
							data-active={controlsOpen ? "true" : undefined}
							onClick={() => setControlsOpen((v) => !v)}
							title="Display & forces"
							type="button"
						>
							<SettingsIcon />
						</button>
					</div>

					{controlsOpen ? (
						<div className={styles["graphControlsPanel"]}>
							<div className={styles["controlGroup"]}>
								<span className={styles["controlLabel"]}>Color by</span>
								<div className={styles["segmentedSmall"]}>
									{(["space", "type", "tag"] as const).map((m) => (
										<button
											className={styles["miniPill"]}
											data-active={colorMode === m ? "true" : undefined}
											key={m}
											onClick={() => setColorMode(m)}
											type="button"
										>
											{m}
										</button>
									))}
								</div>
							</div>

							{!centerNoteId ? (
								<label className={styles["controlCheck"]}>
									<input
										checked={groupByPlace}
										onChange={(e) => setGroupByPlace(e.target.checked)}
										type="checkbox"
									/>
									<span>Group by place</span>
								</label>
							) : null}
							<label className={styles["controlCheck"]}>
								<input
									checked={includeGhosts}
									onChange={(e) => setIncludeGhosts(e.target.checked)}
									type="checkbox"
								/>
								<span>Unresolved [[links]]</span>
							</label>
							<label className={styles["controlCheck"]}>
								<input
									checked={includeOrphans}
									onChange={(e) => setIncludeOrphans(e.target.checked)}
									type="checkbox"
								/>
								<span>Orphan notes</span>
							</label>
							<label className={styles["controlCheck"]}>
								<input
									checked={showLabels}
									onChange={(e) => setShowLabels(e.target.checked)}
									type="checkbox"
								/>
								<span>Labels</span>
							</label>
							<label className={styles["controlCheck"]}>
								<input
									checked={showArrows}
									onChange={(e) => setShowArrows(e.target.checked)}
									type="checkbox"
								/>
								<span>Link arrows</span>
							</label>

							<label className={styles["controlRange"]}>
								<span>Repel</span>
								<input
									max={4500}
									min={600}
									onChange={(e) => {
										setRepel(Number(e.target.value));
										alphaRef.current = 0.65;
									}}
									step={100}
									type="range"
									value={repel}
								/>
							</label>
							<label className={styles["controlRange"]}>
								<span>Link length</span>
								<input
									max={220}
									min={50}
									onChange={(e) => {
										setLinkDist(Number(e.target.value));
										alphaRef.current = 0.65;
									}}
									step={5}
									type="range"
									value={linkDist}
								/>
							</label>
						</div>
					) : null}
				</div>
			) : null}

			{/* Bottom-left stats + legend */}
			{!compact && data && data.nodes.length > 0 ? (
				<div className={styles["graphFooterHud"]}>
					<div className={styles["graphStats"]}>
						<span>{data.stats.notes} notes</span>
						<span>·</span>
						<span>{data.stats.links} links</span>
						{data.stats.ghosts > 0 ? (
							<>
								<span>·</span>
								<span>{data.stats.ghosts} ghost</span>
							</>
						) : null}
						<span>·</span>
						<span>
							{data.stats.spaces} {data.stats.spaces === 1 ? "space" : "spaces"}
						</span>
					</div>
					{legendItems.length > 0 ? (
						<div className={styles["graphLegend"]}>
							{legendItems.map((item) => {
								const clickable = colorMode === "space" && Boolean(vaultCtx);
								const active =
									clickable && vaultCtx?.spaceFilter === item.space;
								if (clickable) {
									return (
										<button
											className={styles["legendItemBtn"]}
											data-active={active ? "true" : undefined}
											key={item.space || item.label}
											onClick={() =>
												vaultCtx?.setSpaceFilter(
													active ? undefined : item.space,
												)
											}
											type="button"
										>
											<span
												className={styles["legendDot"]}
												style={{ background: item.color }}
											/>
											<span>{item.label}</span>
										</button>
									);
								}
								return (
									<span className={styles["legendItem"]} key={item.label}>
										<span
											className={styles["legendDot"]}
											style={{ background: item.color }}
										/>
										<span>{item.label}</span>
									</span>
								);
							})}
						</div>
					) : null}
				</div>
			) : null}
		</div>
	);
}

// Helper so GraphCanvas works cleanly both inside VaultProvider and standalone in VaultPane.
function useOptionalVault() {
	try {
		return useVault();
	} catch {
		return null;
	}
}
