import { plugin } from "@earendil-works/pi-roam/v1";

// Shared token only. A contribution never registers a tool or supplies an executor.
type Presentation = {
	/** A preferred standalone name, subject to PCC's collision rules. */
	readonly alias?: string;
	readonly exposure?: "direct" | "deferred" | "hidden";
};

export type ToolPresentations = ReadonlyMap<string, Presentation>;

export const PccToolPresentation = plugin("howaboua.pcc").registry<
	Readonly<Record<string, Presentation>>,
	ToolPresentations
>("tool-presentation", { version: 1 });
