// Pure-TS Codex relationship, cache affinity, fast mode, verbosity, Responses Lite, and stream exclusion helpers.
// Strictly preserves ProviderDoc.sessionId (never mutates or overrides sessionId).

import type {
	CodexVerbosity,
	FastModeConfig,
	FastTier,
	OpenAIOptions,
	VerbosityScope,
} from "./contract.ts";

const PARENT_HEADER = "x-codex-parent-thread-id";
const SUBAGENT_HEADER = "x-openai-subagent";
const TURN_METADATA_HEADER = "x-codex-turn-metadata";
const EXCLUDE_HEADER = "x-codex-exclude";
const EXCLUDE_FIELDS_HEADER = "x-codex-exclude-stream-fields";
const ROUTING_HINT_HEADER = "x-codex-routing-hint";
const RESPONSES_LITE_HEADER = "x-openai-internal-codex-responses-lite";
const DEFAULT_TOOL_NAMESPACE = "functions";
const PROMPT_CACHE_KEY_MAX = 64;

export type CodexAgentRelationship = {
	readonly parentThreadId?: string;
	readonly subagentKind?: string;
	readonly cacheAffinityId?: string;
};

type FastModeFamily = "astra" | "sol" | "terra" | "luna";

export const DEFAULT_OPENAI_OPTIONS: OpenAIOptions = {
	verbosity: "low",
	verbosityScope: "automatic",
	fast: { astra: "off", sol: "off", terra: "off", luna: "off", other: "off" },
	codexFeatures: false,
	proxyResponsesLite: false,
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

function mergeTurnMetadata(
	existing: unknown,
	relationship: CodexAgentRelationship,
): string | undefined {
	if (!relationship.parentThreadId && !relationship.subagentKind)
		return undefined;
	let parsed: Record<string, unknown> = {};
	if (typeof existing === "string" && existing.length > 0) {
		try {
			const raw: unknown = JSON.parse(existing);
			if (isObject(raw)) parsed = raw;
		} catch {
			parsed = {};
		}
	}
	return JSON.stringify({
		...parsed,
		...(relationship.parentThreadId !== undefined
			? { parent_thread_id: relationship.parentThreadId }
			: {}),
		...(relationship.subagentKind !== undefined
			? { subagent_kind: relationship.subagentKind }
			: {}),
	});
}

function clampPromptCacheKey(key: string): string {
	const chars = Array.from(key);
	return chars.length <= PROMPT_CACHE_KEY_MAX
		? key
		: chars.slice(0, PROMPT_CACHE_KEY_MAX).join("");
}

/** Resolves a model ID to a Codex fast-mode family name when recognized. */
function resolveCodexModelFamily(
	modelId: string | undefined,
): FastModeFamily | undefined {
	const id = modelId?.split("/").at(-1)?.trim().toLowerCase();
	if (id === "gpt-reserve") return "luna";
	const family = /^gpt-\d+(?:\.\d+)*-(astra|sol|terra|luna)(?:-|$)/.exec(
		id ?? "",
	)?.[1];
	return family === "astra" ||
		family === "sol" ||
		family === "terra" ||
		family === "luna"
		? family
		: undefined;
}

/** Resolves the effective Responses `service_tier` for a model ID from per-family fast mode settings. */
export function resolveFastModeServiceTier(
	fast: FastModeConfig,
	modelId: string | undefined,
): "priority" | "ultrafast" | undefined {
	const value: FastTier = fast[resolveCodexModelFamily(modelId) ?? "other"];
	if (value === "off") return undefined;
	if (value === "ultrafast") {
		const leaf = modelId?.split("/").at(-1)?.trim().toLowerCase();
		// GPT-6.3 Astra supports Fast (priority) mode, not Ultrafast mode.
		return leaf && /^gpt-6\.3-astra(?:$|[-@])/.test(leaf)
			? "priority"
			: "ultrafast";
	}
	return "priority";
}

/** Mirrors `pi-codex-provider` automatic verbosity scoping for direct Responses models. */
function prefersResponsesVerbosityOverride(
	provider: string,
	api: string,
	modelId: string,
): boolean {
	const p = provider.toLowerCase();
	const a = api.toLowerCase();
	const id = modelId.toLowerCase();
	return (
		p.includes("codex") ||
		a.includes("codex") ||
		id.includes("codex") ||
		((p.includes("openai") || a.includes("openai")) && id.includes("gpt")) ||
		((p.includes("copilot") || a.includes("copilot")) && id.includes("gpt"))
	);
}

/** True when a direct/custom model ID supports Codex Responses Lite framing. */
export function supportsProxyResponsesLite(
	modelId: string | undefined,
): boolean {
	const leaf = modelId?.split("/").at(-1)?.trim().toLowerCase() ?? "";
	return (
		/^gpt-6(?:[.-]|$)/i.test(leaf) ||
		/^gpt-5\.6(?:-(?:luna|terra|sol))?$/i.test(leaf)
	);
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

function namespaceResponsesLiteTools(tools: readonly unknown[]): unknown[] {
	const children: unknown[] = [];
	const output: unknown[] = [];
	let insertionIndex: number | undefined;
	let description = "";

	for (const tool of tools) {
		if (
			isObject(tool) &&
			(tool.type === "function" || tool.type === "custom")
		) {
			insertionIndex ??= output.length;
			children.push(tool);
			continue;
		}
		if (
			isObject(tool) &&
			tool.type === "namespace" &&
			tool.name === DEFAULT_TOOL_NAMESPACE &&
			Array.isArray(tool.tools)
		) {
			insertionIndex ??= output.length;
			children.push(...tool.tools);
			if (typeof tool.description === "string" && tool.description.trim()) {
				description = tool.description;
			}
			continue;
		}
		output.push(tool);
	}

	if (children.length === 0) return output;
	output.splice(insertionIndex ?? output.length, 0, {
		type: "namespace",
		name: DEFAULT_TOOL_NAMESPACE,
		description,
		tools: children,
	});
	return output;
}

function namespaceResponsesLiteInputTools(
	input: readonly unknown[],
): unknown[] {
	return input.map((item) => {
		if (!isObject(item) || !Array.isArray(item.tools)) return item;
		if (item.type !== "additional_tools" && item.type !== "tool_search_output")
			return item;
		return { ...item, tools: namespaceResponsesLiteTools(item.tools) };
	});
}

function prepareLiteContent(content: unknown): unknown {
	if (!Array.isArray(content)) return content;
	return content.map((item) => {
		if (!isObject(item) || item.type !== "input_image") return item;
		if (
			typeof item.image_url === "string" &&
			/^https?:\/\//i.test(item.image_url)
		) {
			return {
				type: "input_text",
				text: "image content omitted because remote image URLs are not supported",
			};
		}
		const { detail: _detail, ...image } = item;
		return image;
	});
}

function prepareLiteInput(input: readonly unknown[]): unknown[] {
	const prepared = input.map((item) => {
		if (!isObject(item)) return item;
		if (
			item.type === "message" ||
			item.role === "user" ||
			item.role === "developer" ||
			item.role === "system"
		) {
			return { ...item, content: prepareLiteContent(item.content) };
		}
		if (
			(item.type === "function_call_output" ||
				item.type === "custom_tool_call_output") &&
			isObject(item.output)
		) {
			return {
				...item,
				output: {
					...item.output,
					content: prepareLiteContent(item.output.content),
				},
			};
		}
		if (
			(item.type === "function_call_output" ||
				item.type === "custom_tool_call_output") &&
			Array.isArray(item.output)
		) {
			return { ...item, output: prepareLiteContent(item.output) };
		}
		return item;
	});
	return namespaceResponsesLiteInputTools(prepared);
}

/** Rewrites a compatible Responses payload into Codex Responses Lite framing. */
function applyResponsesLiteRequest(payload: unknown): unknown {
	if (
		!isObject(payload) ||
		typeof payload.model !== "string" ||
		!Array.isArray(payload.input)
	)
		return payload;
	const reasoning = {
		...(isObject(payload.reasoning) ? payload.reasoning : {}),
		context: "all_turns",
	};
	const alreadyLite =
		payload.instructions === undefined &&
		payload.tools === undefined &&
		isObject(payload.input[0]) &&
		payload.input[0].type === "additional_tools";
	if (alreadyLite) {
		return {
			...payload,
			input: namespaceResponsesLiteInputTools(payload.input),
			parallel_tool_calls: false,
			reasoning,
		};
	}
	const instructions =
		typeof payload.instructions === "string" ? payload.instructions : undefined;
	const tools = Array.isArray(payload.tools) ? payload.tools : [];
	const prefix: unknown[] = [
		{
			type: "additional_tools",
			role: "developer",
			tools: namespaceResponsesLiteTools(tools),
		},
		...(instructions && instructions.length > 0
			? [
					{
						type: "message",
						role: "developer",
						content: [{ type: "input_text", text: instructions }],
					},
				]
			: []),
	];
	const { instructions: _instructions, tools: _tools, ...rest } = payload;
	return {
		...rest,
		input: [...prefix, ...prepareLiteInput(payload.input)],
		parallel_tool_calls: false,
		reasoning,
	};
}

/** Keep transport identity with pi-ai. Only the request body shares the parent's cache key. */
export function applyCodexHeaders(
	headers: Record<string, string | null> | undefined,
	relationship: CodexAgentRelationship | undefined,
	modelId: string,
	serviceTier: string | undefined,
	includeSubagentHeaders: boolean,
	responsesLite = false,
): Record<string, string | null> {
	const next: Record<string, string | null> = { ...headers };
	if (!findHeaderKey(next, EXCLUDE_HEADER)) {
		next[EXCLUDE_HEADER] = "tools,usage.attribution";
	}
	if (!findHeaderKey(next, EXCLUDE_FIELDS_HEADER)) {
		next[EXCLUDE_FIELDS_HEADER] =
			"delta.sequence_number,reasoning.added.encrypted_content";
	}
	if (responsesLite) {
		next[RESPONSES_LITE_HEADER] = "true";
	}
	if (next["x-codex-guardian"] !== "reviewer") {
		const hint = `model=${modelId}${serviceTier === undefined ? "" : `;tier=${serviceTier}`}`;
		if (hint.length <= 512 && /^[\x20-\x7e]+$/.test(hint)) {
			next[ROUTING_HINT_HEADER] = hint;
		}
	}
	if (!includeSubagentHeaders || !relationship) return next;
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
		const text = isObject(next.text) ? next.text : {};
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
	if (requestOptions?.responsesLite) {
		const rewritten = applyResponsesLiteRequest(next);
		if (isObject(rewritten)) next = rewritten;
	}
	const includeRel =
		(requestOptions?.applyRelationship ?? true) &&
		includeSubagentHeaders &&
		relationship;
	if (!includeRel) return next;
	const existingMeta = next.client_metadata;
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
		typeof result.prompt_cache_key === "string"
	) {
		result.prompt_cache_key = clampPromptCacheKey(relationship.cacheAffinityId);
	}
	return result;
}
