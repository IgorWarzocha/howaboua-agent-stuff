import { daybreakModels as definitions } from "../shared/daybreak-models.ts";
import type { Api, Model, Provider } from "@earendil-works/pi-roam/v1";

// These subscription model IDs are independent of the Daybreak access toggle.
const daybreakModels = definitions.map<Model<"openai-codex-responses">>(
	(model) => ({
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
	}),
);

export function subscriptionModels(stock: Provider): readonly Model<Api>[] {
	const models = stock.getModels().map((model) => {
		const isGpt56 = /^gpt-5[.]6-(?:luna|terra|sol)$/i.test(model.id);
		if (
			!isGpt56 &&
			!["gpt-6.1-terra", "gpt-6-sol", "gpt-6-luna"].includes(model.id) &&
			!definitions.some(({ id }) => id === model.id)
		)
			return model;
		return {
			...model,
			thinkingLevelMap: { ...model.thinkingLevelMap, off: null },
			contextWindow: isGpt56
				? Math.min(model.contextWindow, 272_000)
				: model.contextWindow,
		};
	});
	const existing = new Set(models.map(({ id }) => id));
	return [...models, ...daybreakModels.filter(({ id }) => !existing.has(id))];
}
