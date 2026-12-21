import type { Api, Model, Provider } from "@earendil-works/pi-roam/v1";

// These subscription model IDs are independent of the Daybreak access toggle.
const daybreakModels = [
	{
		id: "gpt-daybreak-blue-latest",
		name: "Daybreak Blue",
		contextWindow: 272_000,
	},
	{
		id: "gpt-daybreak-red-latest",
		name: "Daybreak Red",
		contextWindow: 372_000,
	},
].map<Model<"openai-codex-responses">>((model) => ({
	...model,
	api: "openai-codex-responses",
	provider: "openai-codex",
	baseUrl: "https://chatgpt.com/backend-api",
	reasoning: true,
	input: ["text", "image"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	maxTokens: 128_000,
	thinkingLevelMap: { off: null, minimal: "low", xhigh: "xhigh", max: "max" },
	compat: {
		supportsOpenAIGrammarTools: true,
		supportsMidConvoSystemMessages: true,
		supportsAdditionalTools: true,
		supportsToolSearch: true,
	},
}));

export function subscriptionModels(stock: Provider): readonly Model<Api>[] {
	const models = stock.getModels();
	const existing = new Set(models.map(({ id }) => id));
	return [...models, ...daybreakModels.filter(({ id }) => !existing.has(id))];
}
