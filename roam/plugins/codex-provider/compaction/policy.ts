import type { Compaction } from "../contract.ts";

export const COMPACTION_HEADER = "x-howaboua-openai-compaction";
export const COMPACT_HEADER = "x-howaboua-openai-compact";

export function encodeCompaction({ method, keep }: Compaction) {
	return method + "," + keep;
}

export function decodeCompaction(header: string | null | undefined) {
	const [method, keep] = (header ?? "").split(",");
	return {
		method: method === "v2" || method === "both" ? method : ("pi" as const),
		keepTokens: (Number(keep) || 64) * 1000,
	};
}
