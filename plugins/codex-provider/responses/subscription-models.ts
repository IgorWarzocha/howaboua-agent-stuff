import type { Api, Model, Provider } from "@earendil-works/pi-roam/v1";

export function subscriptionModels(stock: Provider): readonly Model<Api>[] {
	return stock.getModels().map((model) => {
		const isGpt56 = /^gpt-5[.]6-(?:luna|terra|sol)$/i.test(model.id);
		if (
			!isGpt56 &&
			!["gpt-6.1-terra", "gpt-6-sol", "gpt-6-luna"].includes(model.id)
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
}
