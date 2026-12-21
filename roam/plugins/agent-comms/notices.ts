import { plugin } from "@earendil-works/pi-roam/v1";

// Keep the persisted entry kinds, which predate the unified Comms namespace.
export const AdvisoryEntry = plugin("howaboua.context").entry<{
	windowId: string;
	level: number;
	threshold?: number;
	observedAt: number;
}>("advisory");
export const BoardNoticeEntry = plugin("howaboua.agents.board").entry("notice");
