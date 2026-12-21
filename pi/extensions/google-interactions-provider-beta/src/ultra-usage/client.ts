import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { googleAiUltraProviderId } from "../model.ts";

const ULTRA_USAGE_URL =
	"https://generativelanguage.googleapis.com/v1alpha:getUsagePerUserQuota";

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

function extractBearerToken(
	apiKey: string | undefined,
	headers: Record<string, string | null | undefined> | undefined,
): string | undefined {
	if (apiKey?.trim()) {
		return (
			apiKey
				.trim()
				.replace(/^(?:Bearer|DPoP)\s+/i, "")
				.trim() || undefined
		);
	}
	if (!headers) return undefined;
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() !== "authorization" || typeof value !== "string")
			continue;
		const token = value
			.trim()
			.replace(/^(?:Bearer|DPoP)\s+/i, "")
			.trim();
		if (token) return token;
	}
	return undefined;
}

async function resolveUltraAccessToken(
	ctx: ExtensionContext,
): Promise<string | undefined> {
	const ultraModel = ctx.modelRegistry
		.getAll()
		.find((model) => model.provider === googleAiUltraProviderId);
	if (ultraModel) {
		const auth = await ctx.modelRegistry.getApiKeyAndHeaders(ultraModel);
		if (auth.ok) {
			const token = extractBearerToken(auth.apiKey, auth.headers);
			if (token) return token;
		}
	}
	const fallback = await ctx.modelRegistry.getApiKeyForProvider(
		googleAiUltraProviderId,
	);
	return extractBearerToken(fallback, undefined);
}

function parseUltraUsagePayload(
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

export async function fetchUltraUsage(
	ctx: ExtensionContext,
	options: { signal?: AbortSignal; fetchFn?: typeof fetch } = {},
): Promise<UltraUsageSnapshot> {
	const token = await resolveUltraAccessToken(ctx);
	if (!token) {
		throw new Error(
			"Not signed in to Google AI Ultra. Run /login google-ai-ultra first.",
		);
	}
	const fetchImpl = options.fetchFn ?? fetch;
	const response = await fetchImpl(ULTRA_USAGE_URL, {
		method: "GET",
		headers: {
			Authorization: `Bearer ${token}`,
			Accept: "application/json",
		},
		...(options.signal ? { signal: options.signal } : {}),
	});
	if (!response.ok) {
		const detail = (await response.text().catch(() => "")).trim();
		if (response.status === 401 || response.status === 403) {
			throw new Error(
				`Google AI Ultra rejected the usage request (HTTP ${response.status}). Re-login with /login google-ai-ultra.`,
			);
		}
		throw new Error(
			`Google AI Ultra usage request failed (HTTP ${response.status})${detail ? `: ${detail.slice(0, 160)}` : ""}`,
		);
	}
	const payload: unknown = await response.json();
	return parseUltraUsagePayload(payload);
}
