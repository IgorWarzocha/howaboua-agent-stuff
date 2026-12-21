// Model scope matching and mid-conversation reasoning capability checks for howaboua.pcc.

export const EXECUTION_MODES = [
	"psychoscript-code",
	"psychoscript-notebook",
	"off",
] as const;

export type ExecutionMode = (typeof EXECUTION_MODES)[number];

export const MODEL_SCOPE_MODES = ["all", "automatic", "selected"] as const;

export type ModelScopeMode = (typeof MODEL_SCOPE_MODES)[number];

export interface ScopedModelDescriptor {
	/** Pi Roam provider ThingId (or raw provider id). */
	readonly provider: string;
	/** Resolved pi-ai provider type (e.g. `"openai"`, `"openai-codex"`, `"anthropic"`), when known. */
	readonly providerType?: string | undefined;
	readonly api?: string | undefined;
	readonly id: string;
}

/** Matches Codex and GPT models when `modelScope` is `"automatic"`. */
function isPreferredToolkitModel(model: ScopedModelDescriptor): boolean {
	const provider = (model.providerType ?? model.provider).toLowerCase();
	const api = (model.api ?? "").toLowerCase();
	const id = model.id.toLowerCase();
	const isCopilotGpt =
		(provider.includes("copilot") || api.includes("copilot")) &&
		id.includes("gpt");
	const isOpenAiGpt =
		(provider.includes("openai") || api.includes("openai")) &&
		id.includes("gpt");
	return (
		provider.includes("codex") ||
		api.includes("codex") ||
		id.includes("codex") ||
		isOpenAiGpt ||
		isCopilotGpt
	);
}

/** Validates and normalizes a `"provider/modelId"` override key. */
export function normalizeModelOverrideKey(raw: string): string | undefined {
	const trimmed = raw.trim();
	const slash = trimmed.indexOf("/");
	if (slash <= 0 || slash === trimmed.length - 1) return undefined;
	if (/\s/.test(trimmed)) return undefined;
	return trimmed;
}

/** Returns whether PCC tools and guidelines are active for `model`. */
export function isModelInScope(
	model: ScopedModelDescriptor | undefined,
	scope: ModelScopeMode,
	overrides: Readonly<Record<string, boolean>>,
): boolean {
	if (!model) return scope === "all";
	// Match both the provider ThingId and resolved providerType so human-readable overrides work in Pi Roam.
	if (model.providerType && model.providerType !== model.provider) {
		const typedKey = `${model.providerType}/${model.id}`;
		if (Object.hasOwn(overrides, typedKey)) return overrides[typedKey] === true;
	}
	const key = `${model.provider}/${model.id}`;
	if (Object.hasOwn(overrides, key)) return overrides[key] === true;
	if (scope === "all") return true;
	if (scope === "automatic") return isPreferredToolkitModel(model);
	return false;
}

/** Returns whether `model` supports cache-preserving mid-conversation reasoning changes. */
export function isAutoReasoningSupported(model: {
	readonly reasoning: boolean;
	readonly compat?: object;
}): boolean {
	if (
		!model.reasoning ||
		typeof model.compat !== "object" ||
		model.compat === null
	)
		return false;
	return (
		"supportsMidConvoEffort" in model.compat &&
		model.compat.supportsMidConvoEffort === true
	);
}
