import type { Api, Model } from "@earendil-works/pi-ai";

export const googleProviderId = "google";
export const googleAiUltraProviderId = "google-ai-ultra";
export const interactionsApi = "google-interactions";
export const generateContentApi = "google-generative-ai";
const interactionsBaseUrl = "https://generativelanguage.googleapis.com/v1beta";

const interactionsModelIds = new Set([
	"gemini-4-hydrogen",
	"gemini-4-neon",
	"gemini-4-carbon",
]);

export function isGoogleApiInteractionsModel(
	model: Model<Api> | undefined,
): boolean {
	return (
		model?.provider === googleProviderId &&
		model.api === generateContentApi &&
		interactionsModelIds.has(model.id) &&
		model.baseUrl.replace(/\/+$/, "") === interactionsBaseUrl
	);
}

export function isGoogleAiUltraModel(model: Model<Api> | undefined): boolean {
	return (
		model?.provider === googleAiUltraProviderId && model.api === interactionsApi
	);
}

export function isInteractionsModel(model: Model<Api> | undefined): boolean {
	return isGoogleApiInteractionsModel(model) || isGoogleAiUltraModel(model);
}

// Google's v1beta system_input is only supported on Gemini 4 Hydrogen, Neon
// and Carbon; other Ultra models (e.g. gemini-3.5-flash-lite) return HTTP 400.
export function supportsMidConvoSystemMessages(
	model: Model<Api> | undefined,
): boolean {
	return Boolean(
		model && isInteractionsModel(model) && interactionsModelIds.has(model.id),
	);
}

export function interactionsEndpointUrl(model: Model<Api>): string {
	const base = model.baseUrl.replace(/\/+$/, "");
	return isGoogleAiUltraModel(model)
		? `${base}/interactions:createPerUserQuota`
		: `${base}/interactions`;
}

// Pi keeps the public model metadata. Replay uses the actual wire identity so
// that GenerateContent signatures are never sent to Interactions or vice versa.
export function interactionsWireModel(model: Model<Api>): Model<Api> {
	return {
		...model,
		api: interactionsApi,
		compat: {
			supportsMidConvoSystemMessages: supportsMidConvoSystemMessages(model),
			...model.compat,
		},
	};
}
