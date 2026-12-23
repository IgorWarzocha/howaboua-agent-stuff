import type { Api, Model } from "@earendil-works/pi-ai";

export const googleProviderId = "google";
export const googleAiUltraProviderId = "google-ai-ultra";
export const interactionsApi = "google-interactions";
export const generateContentApi = "google-generative-ai";
export const heliumModelId = "gemini-helium";
const interactionsBaseUrl = "https://generativelanguage.googleapis.com/v1beta";

const interactionsModelIds = new Set([
	heliumModelId,
	"gemini-4-hydrogen",
	"gemini-4-neon",
	"gemini-4-carbon",
]);

export function isInteractionsModelId(id: string): boolean {
	return interactionsModelIds.has(id);
}

export function isGoogleApiInteractionsModel(
	model: Model<Api> | undefined,
): boolean {
	return (
		model?.provider === googleProviderId &&
		model.api === generateContentApi &&
		isInteractionsModelId(model.id) &&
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

// Google's mid-conversation instructions allowlist also gates AI Studio
// routing above. Other Ultra models reject system_input with HTTP 400.
export function supportsMidConvoSystemMessages(
	model: Model<Api> | undefined,
): boolean {
	return Boolean(
		model && isInteractionsModel(model) && isInteractionsModelId(model.id),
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
