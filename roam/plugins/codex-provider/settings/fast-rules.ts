import type { ModelProviderInfo } from "@earendil-works/pi-roam/v1/providers";
import type { FastChange, FastRules } from "../contract.ts";

export function isSubscription(info: ModelProviderInfo) {
	return (
		info.providerType === "openai-codex" &&
		info.method === "oauth" &&
		info.status === "signedIn"
	);
}

export function changeFast(
	rules: FastRules,
	{ provider, family, tier }: FastChange,
): FastRules {
	const next = rules.filter(
		(rule) => rule.provider !== provider || rule.family !== family,
	);
	if (tier !== null) next.push({ provider, family, tier });
	return next;
}
