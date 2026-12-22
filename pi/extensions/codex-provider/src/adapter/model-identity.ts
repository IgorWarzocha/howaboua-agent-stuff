import { prefersResponsesVerbosityOverride as automaticVerbosity } from "../shared/codex-request.ts";
import type { Api, Model } from "@earendil-works/pi-ai";
import { isCodexTransportModel } from "./codex-tool-provider.ts";
export { isCodexTransportModel };

export function supportsCodexReasoningUpdates(
	model: Model<Api> | undefined,
): boolean {
	return (
		isCodexTransportModel(model) &&
		model.compat?.supportsMidConvoEffort === true
	);
}

export function isCanonicalCodexBaseUrl(
	value: string | null | undefined,
): boolean {
	if (!value?.trim()) return false;
	try {
		const url = new URL(value);
		const path = url.pathname.replace(/\/+$/, "");
		return (
			url.protocol === "https:" &&
			url.hostname === "chatgpt.com" &&
			url.port === "" &&
			url.username === "" &&
			url.password === "" &&
			url.search === "" &&
			url.hash === "" &&
			(path === "/backend-api" || path === "/backend-api/codex")
		);
	} catch {
		return false;
	}
}

export function isCanonicalCodexSubscriptionModel(
	model: Model<Api> | undefined,
): boolean {
	return Boolean(
		isCodexTransportModel(model) && isCanonicalCodexBaseUrl(model.baseUrl),
	);
}

export function isStandardCodexSubscriptionModel(
	model: Model<Api> | undefined,
): boolean {
	return (
		model?.provider === "openai-codex" &&
		isCanonicalCodexSubscriptionModel(model)
	);
}

/** Automatic preserves the historical verbosity scope; it does not opt in to passthrough. */
export function prefersResponsesVerbosityOverride(model: Model<Api>): boolean {
	return automaticVerbosity(model.provider, model.api, model.id);
}
