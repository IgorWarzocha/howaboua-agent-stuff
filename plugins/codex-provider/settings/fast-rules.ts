import type { ModelProviderInfo } from "@earendil-works/pi-roam/v1/providers";
import type { FastChange, FastModeConfig, FastRules } from "../contract.ts";

const FAMILIES = Object.keys({
	astra: true,
	sol: true,
	terra: true,
	luna: true,
	other: true,
} satisfies Record<keyof FastModeConfig, true>) as (keyof FastModeConfig)[];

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
	const changed = family === "all" ? FAMILIES : [family];
	const next = rules.filter(
		(rule) => rule.provider !== provider || !changed.includes(rule.family),
	);
	if (tier !== null)
		next.push(...changed.map((each) => ({ provider, family: each, tier })));
	return next;
}
