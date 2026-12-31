import {
	resolveCodexModelFamily,
	supportsUltrafastModel,
} from "../fast-mode.ts";

export type FastModeConfig = Record<
	"astra" | "sol" | "terra" | "luna" | "other",
	boolean | "ultrafast"
>;

/** What the wire code reads from a host's settings. */
export type CodexRequestPolicy = {
	openai: { fast: FastModeConfig; daybreak: boolean | null };
	compaction?: { method: string };
};

export function resolveFastModeServiceTier(
	fast: FastModeConfig,
	modelId: string | undefined,
): "priority" | "ultrafast" | undefined {
	const value = fast[resolveCodexModelFamily(modelId) ?? "other"];
	if (value === "ultrafast")
		return supportsUltrafastModel(modelId) ? "ultrafast" : "priority";
	return value ? "priority" : undefined;
}

export function nativeCompactionConfigured(
	compaction: CodexRequestPolicy["compaction"] | undefined,
): boolean {
	return compaction !== undefined && compaction.method !== "pi";
}
