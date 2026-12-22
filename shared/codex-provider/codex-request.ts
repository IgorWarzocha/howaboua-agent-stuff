export const PARENT_HEADER = "x-codex-parent-thread-id";
export const SUBAGENT_HEADER = "x-openai-subagent";
export const TURN_METADATA_HEADER = "x-codex-turn-metadata";
export type CodexAgentRelationship = {
	readonly parentThreadId?: string;
	readonly subagentKind?: string;
	readonly cacheAffinityId?: string;
};

export function addCodexCacheAffinity(
	headers: Record<string, string | null>,
	cacheAffinityId: string | undefined,
): void {
	if (
		cacheAffinityId &&
		!Object.keys(headers).some((name) => name.toLowerCase() === "session-id")
	)
		headers["session-id"] = cacheAffinityId;
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function mergeTurnMetadata(
	existing: unknown,
	relationship: CodexAgentRelationship,
	strict = false,
): string | undefined {
	if (!strict && !relationship.parentThreadId && !relationship.subagentKind)
		return undefined;
	let parsed: Record<string, unknown> = {};
	if (typeof existing === "string" && (strict || existing.length > 0)) {
		try {
			const raw: unknown = JSON.parse(existing);
			if (isObject(raw)) parsed = raw;
			else if (strict) throw new Error("Invalid Codex turn metadata");
		} catch (error) {
			if (strict) throw error;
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

export function prefersResponsesVerbosityOverride(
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

export const CODEX_RESPONSE_EXCLUSIONS = {
	"x-codex-exclude": "tools,usage.attribution",
	// Finished reasoning still carries ciphertext for replay. Negotiate
	// preliminary fields separately for servers that only know x-codex-exclude.
	"x-codex-exclude-stream-fields":
		"delta.sequence_number,reasoning.added.encrypted_content",
};

export function routingHint(modelId: string, serviceTier?: string) {
	const hint = `model=${modelId}${serviceTier === undefined ? "" : `;tier=${serviceTier}`}`;
	return hint.length <= 512 && /^[\x20-\x7e]+$/.test(hint) ? hint : undefined;
}
