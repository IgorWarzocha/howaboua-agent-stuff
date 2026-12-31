import type { GraphData } from "../contract.ts";
import { itemFilter } from "./item-filter.ts";

export type Members = Map<string, string[]>;

// Places and topics can overlap. Track revealed originals, not competing
// flags on both ends of an ownership line.
export function visibleItems(
	nodes: GraphData["nodes"],
	edges: GraphData["edges"],
	members: Members,
	names: Map<string, string>,
	expanded: ReadonlySet<string>,
	query: string,
) {
	const matches = query.trim() ? itemFilter(query) : undefined;
	const visible = new Set(expanded);
	const grouped = new Set<string>();
	for (const [id, items] of members) {
		for (const item of items) grouped.add(item);
		if (
			matches &&
			names.get(id)?.toLowerCase().includes(query.trim().toLowerCase())
		)
			for (const item of items) visible.add(item);
	}
	for (const n of nodes)
		if ((!n.ghost && !grouped.has(n.id)) || matches?.(n)) visible.add(n.id);
	const ghosts = new Set(nodes.filter((n) => n.ghost).map((n) => n.id));
	for (const edge of edges) {
		if (visible.has(edge.source) && ghosts.has(edge.target))
			visible.add(edge.target);
		if (matches && ghosts.has(edge.target) && visible.has(edge.target))
			visible.add(edge.source);
	}
	return {
		visible,
		edges: edges.filter((e) => visible.has(e.source) && visible.has(e.target)),
	};
}
