import type { GraphNode, LibraryOverview, SpaceInfo } from "../contract.ts";

export const graphGroupings = ["Topics", "Places", "Kinds"] as const;
export type GraphGrouping = (typeof graphGroupings)[number];
export interface Group {
	readonly id: string;
	readonly name: string;
	readonly kind: SpaceInfo["kind"] | "topic" | "kind";
	readonly place?: SpaceInfo;
}

const kinds: Readonly<Record<string, string>> = {
	Canvas: "Canvases",
	Widget: "Widgets",
	Image: "Images",
	Audio: "Audio",
};

export function placeGroup(place: SpaceInfo): Group {
	return { id: "place:" + place.id, kind: place.kind, name: place.name, place };
}

// The layout owns these hubs. Real graph nodes retain their ids, places,
// links and degrees in every mode.
export function groupFor(
	node: GraphNode,
	mode: GraphGrouping,
	overview: LibraryOverview,
	spaces: ReadonlyMap<string, SpaceInfo>,
): Group | undefined {
	if (mode === "Kinds") {
		const kind = node.id.startsWith("doc:") ? "Document" : node.noteType;
		return {
			id: "kind:" + kind,
			name: kind === "Document" ? "Documents" : (kinds[kind] ?? kind),
			kind: "kind",
		};
	}
	const topic = mode === "Topics" && overview.topics?.[node.id];
	if (topic)
		return {
			id: "topic:" + topic.normalize("NFKC").toLowerCase(),
			name: topic,
			kind: "topic",
		};
	const place = spaces.get(node.space);
	return place ? placeGroup(place) : undefined;
}
