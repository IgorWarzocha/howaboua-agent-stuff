import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { googleAiUltraProviderId } from "../shared/model.ts";
import {
	parseUltraUsagePayload,
	type UltraUsageSnapshot,
} from "../shared/ultra-usage.ts";

const ULTRA_USAGE_URL =
	"https://generativelanguage.googleapis.com/v1alpha:getUsagePerUserQuota";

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
