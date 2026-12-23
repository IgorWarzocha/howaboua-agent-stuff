import {
	resolveCodexModelFamily,
	supportsUltrafastModel,
} from "../shared/fast-mode.ts";
import { clampOpenAIPromptCacheKey } from "../shared/prompt-cache-key.ts";
import {
	applyResponsesLiteRequest,
	isResponsesLiteCompatibleBody,
} from "../shared/responses-lite.ts";
export {
	supportsResponsesLiteModel as supportsSubscriptionResponsesLite,
	supportsProxyResponsesLite,
} from "../shared/responses-lite-model.ts";
import {
	type CodexAgentRelationship,
	addCodexCacheAffinity,
	mergeTurnMetadata,
	prefersResponsesVerbosityOverride,
	routingHint,
	CODEX_RESPONSE_EXCLUSIONS,
	PARENT_HEADER,
	SUBAGENT_HEADER,
	TURN_METADATA_HEADER,
} from "../shared/codex-request.ts";
export type { CodexAgentRelationship };

import type {
	CodexVerbosity,
	FastModeConfig,
	FastTier,
	OpenAIOptions,
	VerbosityScope,
} from "../contract.ts";

const ROUTING_HINT_HEADER = "x-codex-routing-hint";
const RESPONSES_LITE_HEADER = "x-openai-internal-codex-responses-lite";

export const DEFAULT_OPENAI_OPTIONS: OpenAIOptions = {
	daybreak: false,
	cacheDiagnostics: "off",
	verbosity: "low",
	verbosityScope: "automatic",
	fast: { astra: "off", sol: "off", terra: "off", luna: "off", other: "off" },
	codexFeatures: false,
	proxyResponsesLite: false,
	keepalive: { standard: "off", luna: "off", lunaInterval: "2.5" },
	compaction: { method: "pi", keep: "16" },
};

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function findHeaderKey(
	headers: Record<string, string | null>,
	targetLower: string,
): string | undefined {
	return Object.keys(headers).find((key) => key.toLowerCase() === targetLower);
}

/** Resolves the effective Responses `service_tier` for a model ID from per-family fast mode settings. */
export function resolveFastModeServiceTier(
	fast: FastModeConfig,
	modelId: string | undefined,
): "priority" | "ultrafast" | undefined {
	const value: FastTier = fast[resolveCodexModelFamily(modelId) ?? "other"];
	if (value === "off") return undefined;
	if (value === "ultrafast")
		return supportsUltrafastModel(modelId) ? "ultrafast" : "priority";
	return "priority";
}

/** Determines whether verbosity override applies for the current mode, scope, and model. */
export function shouldApplyVerbosity(
	mode: "codex" | "direct",
	scope: VerbosityScope,
	codexFeatures: boolean,
	provider: string,
	api: string,
	modelId: string,
): boolean {
	if (mode === "codex" || codexFeatures) return true;
	if (scope === "all") return true;
	if (scope === "automatic")
		return prefersResponsesVerbosityOverride(provider, api, modelId);
	return false;
}

/** Serializes `FastModeConfig` into a compact header string for server-to-worker handoff. */
export function encodeFastHeader(fast: FastModeConfig): string {
	return `astra=${fast.astra},sol=${fast.sol},terra=${fast.terra},luna=${fast.luna},other=${fast.other}`;
}

/** Parses a `FastModeConfig` from its compact header string, falling back to `off`. */
export function decodeFastHeader(
	raw: string | null | undefined,
): FastModeConfig {
	const next: { -readonly [K in keyof FastModeConfig]: FastTier } = {
		astra: "off",
		sol: "off",
		terra: "off",
		luna: "off",
		other: "off",
	};
	if (!raw) return next;
	for (const part of raw.split(",")) {
		const [key, val] = part.split("=");
		if (
			(key === "astra" ||
				key === "sol" ||
				key === "terra" ||
				key === "luna" ||
				key === "other") &&
			(val === "off" || val === "priority" || val === "ultrafast")
		) {
			next[key] = val;
		}
	}
	return next;
}

/** Validates a verbosity string from an internal header. */
export function decodeVerbosity(
	raw: string | null | undefined,
): CodexVerbosity {
	return raw === "medium" || raw === "high" ? raw : "low";
}

/** Validates a verbosity scope string from an internal header. */
export function decodeVerbosityScope(
	raw: string | null | undefined,
): VerbosityScope {
	return raw === "all" || raw === "selected" ? raw : "automatic";
}

export function applyCodexHeaders(
	headers: Record<string, string | null> | undefined,
	relationship: CodexAgentRelationship | undefined,
	modelId: string,
	serviceTier: string | undefined,
	includeSubagentHeaders: boolean,
	responsesLite = false,
): Record<string, string | null> {
	const next: Record<string, string | null> = { ...headers };
	for (const [key, value] of Object.entries(CODEX_RESPONSE_EXCLUSIONS))
		if (!findHeaderKey(next, key)) next[key] = value;
	if (responsesLite) {
		next[RESPONSES_LITE_HEADER] = "true";
	}
	const previous = findHeaderKey(next, ROUTING_HINT_HEADER);
	if (previous) delete next[previous];
	if (
		next[findHeaderKey(next, "x-codex-guardian") ?? "x-codex-guardian"] !==
		"reviewer"
	) {
		const hint = routingHint(modelId, serviceTier);
		if (hint) next[ROUTING_HINT_HEADER] = hint;
	}
	if (!includeSubagentHeaders || !relationship) return next;
	addCodexCacheAffinity(next, relationship.cacheAffinityId);
	if (relationship.parentThreadId !== undefined) {
		next[PARENT_HEADER] = relationship.parentThreadId;
	}
	if (relationship.subagentKind !== undefined) {
		next[SUBAGENT_HEADER] = relationship.subagentKind;
	}
	const existingKey = findHeaderKey(next, TURN_METADATA_HEADER);
	const merged = mergeTurnMetadata(
		existingKey ? next[existingKey] : undefined,
		relationship,
	);
	if (merged !== undefined) {
		if (existingKey && existingKey !== TURN_METADATA_HEADER)
			delete next[existingKey];
		next[TURN_METADATA_HEADER] = merged;
	}
	return next;
}

/** Merges verbosity, service_tier, Responses Lite framing, Codex relationship metadata, and prompt_cache_key onto a request body. */
export function applyCodexBody(
	payload: unknown,
	relationship: CodexAgentRelationship | undefined,
	includeSubagentHeaders: boolean,
	requestOptions?: {
		readonly applyVerbosity: boolean;
		readonly verbosity: CodexVerbosity;
		readonly serviceTier: "priority" | "ultrafast" | undefined;
		readonly applyRelationship: boolean;
		readonly responsesLite: boolean;
	},
): unknown {
	if (!isObject(payload)) return payload;
	let next: Record<string, unknown> = payload;
	if (requestOptions?.applyVerbosity) {
		const text = isObject(next["text"]) ? next["text"] : {};
		next = {
			...next,
			...(requestOptions.serviceTier
				? { service_tier: requestOptions.serviceTier }
				: {}),
			text: { ...text, verbosity: requestOptions.verbosity },
		};
	} else if (requestOptions?.serviceTier) {
		next = { ...next, service_tier: requestOptions.serviceTier };
	}
	if (requestOptions?.responsesLite && isResponsesLiteCompatibleBody(next))
		next = applyResponsesLiteRequest(next);
	const includeRel =
		(requestOptions?.applyRelationship ?? true) &&
		includeSubagentHeaders &&
		relationship;
	if (!includeRel) return next;
	const existingMeta = next["client_metadata"];
	const metadata: Record<string, string> = isObject(existingMeta)
		? { ...(existingMeta as Record<string, string>) }
		: {};
	const merged = mergeTurnMetadata(
		metadata[TURN_METADATA_HEADER],
		relationship,
	);
	if (merged !== undefined) metadata[TURN_METADATA_HEADER] = merged;
	if (relationship.parentThreadId !== undefined)
		metadata[PARENT_HEADER] = relationship.parentThreadId;
	if (relationship.subagentKind !== undefined)
		metadata[SUBAGENT_HEADER] = relationship.subagentKind;
	const result: Record<string, unknown> = {
		...next,
		...(Object.keys(metadata).length > 0 ? { client_metadata: metadata } : {}),
	};
	if (
		relationship.cacheAffinityId !== undefined &&
		typeof result["prompt_cache_key"] === "string"
	) {
		result["prompt_cache_key"] = clampOpenAIPromptCacheKey(
			relationship.cacheAffinityId,
		);
	}
	return result;
}
