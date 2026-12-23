import {
	arr,
	nullable,
	num,
	obj,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { parseUltraUsagePayload } from "./shared/ultra-usage.ts";

export const UltraUsage = obj({
	remainingPercentage: num(),
	resetAtMs: nullable(num()),
	modelUsages: arr(obj({ modelId: str(), usedPercentage: num() })),
});
export type UltraUsage = Static<typeof UltraUsage>;

export async function fetchUltraUsage(
	auth: { headers?: Record<string, string | null | undefined> | undefined },
	signal?: AbortSignal,
): Promise<UltraUsage> {
	const authorization = Object.entries(auth.headers ?? {}).find(
		([name]) => name.toLowerCase() === "authorization",
	)?.[1];
	if (!authorization?.startsWith("Bearer "))
		throw new Error("Sign in to Google AI Ultra again.");
	const response = await fetch(
		"https://generativelanguage.googleapis.com/v1alpha:getUsagePerUserQuota",
		{
			headers: { Authorization: authorization, Accept: "application/json" },
			redirect: "error",
			signal: AbortSignal.any([
				...(signal ? [signal] : []),
				AbortSignal.timeout(15000),
			]),
		},
	);
	if (!response.ok) {
		await response.body?.cancel();
		throw new Error(
			"Google AI Ultra usage request failed (HTTP " + response.status + ").",
		);
	}
	const { remainingPercentage, resetAtMs, modelUsages } =
		parseUltraUsagePayload(await response.json());
	return { remainingPercentage, resetAtMs: resetAtMs ?? null, modelUsages };
}
