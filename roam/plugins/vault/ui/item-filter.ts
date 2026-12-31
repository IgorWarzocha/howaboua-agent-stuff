import type { GraphNode, NoteSummary } from "../contract.ts";

// Match the same labels in the explorer, side pane and graph spotlight.
// Full text (including Canvas items) belongs to Quick switcher.
export function itemFilter(query: string) {
	const terms = query.trim().toLowerCase().split(/\s+/u);
	return (item: NoteSummary | GraphNode) => {
		const name = "title" in item ? item.title : item.label;
		const aliases = "aliases" in item ? item.aliases.join(" ") : "";
		const kind = item.id.startsWith("doc:") ? "Document Markdown" : "";
		const text = [
			name,
			item.path,
			item.spaceName,
			item.noteType,
			kind,
			...item.tags,
			aliases,
		]
			.join(" ")
			.toLowerCase();
		return terms.every((term) => text.includes(term));
	};
}
