const declarations = [
	{ type: "web_search", enable_image_understanding: true },
	{ type: "image_generation", action: "generate" },
] as const;

export const HOSTED_TOOLS_PROMPT =
	"Grok web search, page browsing and image generation: call directly, not through a code runner";

export function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function injectHostedTools(payload: unknown, modelId: string) {
	if (
		!isObject(payload) ||
		payload["model"] !== modelId ||
		payload["tool_choice"] === "none"
	)
		return;
	const existing = payload["tools"];
	if (existing !== undefined && !Array.isArray(existing)) return;
	const tools: unknown[] = [...(existing ?? [])];
	for (const tool of declarations) {
		const index = tools.findIndex(
			(item) => isObject(item) && item["type"] === tool.type,
		);
		if (index === -1) tools.push(tool);
		else {
			const prior = tools[index];
			// Preserve existing domain restrictions and generation policy.
			if (tool.type !== "image_generation" && isObject(prior))
				tools[index] = { ...prior, ...tool };
		}
	}
	return { ...payload, tools };
}
