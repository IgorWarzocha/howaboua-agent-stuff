import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { registerHostedResults } from "./results.ts";
import { HOSTED_TOOLS_PROMPT, injectHostedTools } from "./shared/responses.ts";

const HOSTED_TOOLS_SECTION = "xai_hosted_tools";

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
		if (model && isGrokOAuthModel(ctx))
			return injectHostedTools(payload, model.id);
	});
	registerHostedResults(pi);
}
