import { OPENAI_PROMPT_CACHE_KEY_MAX_LENGTH } from "./constants.ts";

export function clampCodexReasoningEffort(
	modelId: string,
	effort: string,
): string {
	const id = modelId.includes("/")
		? (modelId.split("/").pop() ?? modelId)
		: modelId;
	const gpt5MinorMatch = /^gpt-5\.(\d+)/.exec(id);
	const gpt5Minor = gpt5MinorMatch
		? Number.parseInt(gpt5MinorMatch[1]!, 10)
		: undefined;
	if (gpt5Minor !== undefined && gpt5Minor >= 2 && effort === "minimal")
		return "low";
	if (id === "gpt-5.1" && effort === "xhigh") return "high";
	if (id === "gpt-5.1-codex-mini")
		return effort === "high" || effort === "xhigh" ? "high" : "medium";
	return effort;
}

export function clampOpenAIPromptCacheKey(key: string): string {
	const chars = Array.from(key);
	if (chars.length <= OPENAI_PROMPT_CACHE_KEY_MAX_LENGTH) return key;
	return chars.slice(0, OPENAI_PROMPT_CACHE_KEY_MAX_LENGTH).join("");
}
