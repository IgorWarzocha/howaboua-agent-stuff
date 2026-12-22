import { resolveFastModeServiceTier } from "../shared/transport/request-policy.ts";
import { isObject, type ProviderConfig } from "./activation/config.ts";

export function applyCodexRequestOptions(
	payload: unknown,
	config: ProviderConfig,
	options: {
		modelId?: string | undefined;
		serviceTier: boolean;
		persistent: boolean;
	},
): unknown {
	if (!isObject(payload)) return payload;
	const text = isObject(payload["text"]!) ? payload["text"]! : {};
	const modelId =
		typeof payload["model"] === "string" ? payload["model"] : options.modelId;
	const serviceTier = options.serviceTier
		? resolveFastModeServiceTier(config.openai.fast, modelId)
		: undefined;
	// This is the fresh-window effort. The developer bridge pins the original
	// effort instead once chronological configuration updates are present.
	const persistent = options.persistent && modelId === options.modelId;
	const reasoning = isObject(payload["reasoning"]) ? payload["reasoning"] : {};
	return {
		...payload,
		...(persistent ? { reasoning: { ...reasoning, effort: "disabled" } } : {}),
		...(serviceTier ? { service_tier: serviceTier } : {}),
		text: { ...text, verbosity: config.openai.verbosity },
	};
}
