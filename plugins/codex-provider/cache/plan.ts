import type { Keepalive } from "../contract.ts";
import { resolveCodexModelFamily } from "../shared/fast-mode.ts";

export const KEEPALIVE_HEADER = "x-howaboua-openai-keepalive";
export const REFRESH_HEADER = "x-howaboua-openai-refresh";

const MINUTE = 60_000;
/** A terminal closes. A server doesn't, so an idle session must stop by itself. */
const MAX_IDLE_MS = 240 * MINUTE;

export type KeepalivePlan = { intervalMs: number; durationMs: number };

export function encodeKeepalive({ standard, luna, lunaInterval }: Keepalive) {
	return [standard, luna, lunaInterval].join(",");
}

export function keepalivePlan(
	header: string | null | undefined,
	modelId: string,
): KeepalivePlan | undefined {
	const [standard, luna, lunaInterval] = (header ?? "").split(",").map(Number);
	const family = resolveCodexModelFamily(modelId);
	if (family === "luna")
		return luna && lunaInterval
			? { intervalMs: lunaInterval * MINUTE, durationMs: luna * MINUTE }
			: undefined;
	return family && standard
		? { intervalMs: standard * MINUTE, durationMs: MAX_IDLE_MS }
		: undefined;
}
