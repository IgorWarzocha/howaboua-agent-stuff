interface UltraModelUsage {
	modelId: string;
	usedPercentage: number;
}

export interface UltraUsageSnapshot {
	remainingPercentage: number;
	resetTime?: string;
	resetAtMs?: number;
	modelUsages: UltraModelUsage[];
	fetchedAtMs: number;
}

function clampPercent(value: number): number {
	return Math.max(0, Math.min(100, value));
}

export function parseUltraUsagePayload(
	payload: unknown,
	fetchedAtMs = Date.now(),
): UltraUsageSnapshot {
	if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
		throw new Error("Unexpected Google AI Ultra usage response.");
	}
	const data = payload as Record<string, unknown>;
	const rawReset = data["resetTime"];
	const resetTime =
		typeof rawReset === "string" && rawReset.trim().length > 0
			? rawReset.trim()
			: undefined;
	const parsedResetMs = resetTime ? Date.parse(resetTime) : Number.NaN;
	const resetAtMs = Number.isFinite(parsedResetMs) ? parsedResetMs : undefined;
	// Proto3 JSON can omit the zero percentage on an exhausted allowance.
	const {
		remainingPercentage: remaining = resetAtMs !== undefined ? 0 : undefined,
	} = data;
	if (typeof remaining !== "number" || !Number.isFinite(remaining)) {
		throw new Error(
			"Google AI Ultra usage response is missing remainingPercentage.",
		);
	}

	const modelUsages: UltraModelUsage[] = [];
	if (Array.isArray(data["modelUsages"])) {
		for (const item of data["modelUsages"]) {
			if (!item || typeof item !== "object" || Array.isArray(item)) continue;
			const entry = item as Record<string, unknown>;
			const modelId = entry["modelId"];
			const usedPercentage = entry["usedPercentage"];
			if (
				typeof modelId === "string" &&
				modelId.trim().length > 0 &&
				typeof usedPercentage === "number" &&
				Number.isFinite(usedPercentage)
			) {
				modelUsages.push({
					modelId: modelId.trim(),
					usedPercentage: clampPercent(usedPercentage),
				});
			}
		}
	}
	modelUsages.sort(
		(a, b) =>
			b.usedPercentage - a.usedPercentage || a.modelId.localeCompare(b.modelId),
	);

	return {
		remainingPercentage: clampPercent(remaining),
		...(resetTime ? { resetTime } : {}),
		...(resetAtMs !== undefined ? { resetAtMs } : {}),
		modelUsages,
		fetchedAtMs,
	};
}
