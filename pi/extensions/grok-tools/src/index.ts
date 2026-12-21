import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { registerHostedResults } from "./results.ts";

const declarations = [
	{ type: "web_search", enable_image_understanding: true },
	{ type: "image_generation", action: "generate" },
] as const;

const HOSTED_TOOLS_SECTION = "xai_hosted_tools";
const HOSTED_TOOLS_PROMPT =
	"Hosted web search, page browsing, and image generation are native Grok provider tools; invoke them directly, not via exec or tools.*.";

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isGrokOAuthModel(ctx: ExtensionContext): boolean {
	const model = ctx.model;
	return (
		model?.provider === "xai" &&
		model.api === "openai-responses" &&
		ctx.modelRegistry.isUsingOAuth(model)
	);
}

export default function xaiHosted(pi: ExtensionAPI) {
	pi.on("before_agent_start", (event, ctx) => {
		const options = event.systemPromptOptions;
		if (!isGrokOAuthModel(ctx)) {
			delete options.sections[HOSTED_TOOLS_SECTION];
			return;
		}
		if (event.systemPrompt.includes(HOSTED_TOOLS_PROMPT)) return;
		if (options.forceSystemPrompt === undefined) {
			options.sections[HOSTED_TOOLS_SECTION] = HOSTED_TOOLS_PROMPT;
			return;
		}
		options.forceSystemPrompt = `${options.forceSystemPrompt}\n\n${HOSTED_TOOLS_PROMPT}`;
	});
	pi.on("before_provider_request", ({ payload }, ctx) => {
		const model = ctx.model;
		if (
			!model ||
			!isGrokOAuthModel(ctx) ||
			!isObject(payload) ||
			payload["model"] !== model.id ||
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
	});
	registerHostedResults(pi);
}
