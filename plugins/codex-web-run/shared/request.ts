export const DEFAULT_WEB_SEARCH_MODEL = "gpt-6-luna";
const WEB_SEARCH_MAX_OUTPUT_TOKENS = 2_500;
export const WEB_SEARCH_MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

export function buildWebSearchRequest(
	params: Record<string, unknown>,
	options: { id: string; model: string },
): Record<string, unknown> {
	const {
		settings: configuredSettings,
		max_output_tokens: _ignoredOutputOverride,
		...commands
	} = params;
	const settings: Record<string, unknown> =
		configuredSettings &&
		typeof configuredSettings === "object" &&
		!Array.isArray(configuredSettings)
			? { ...configuredSettings }
			: {};
	settings["allowed_callers"] ??= ["direct"];
	settings["external_web_access"] ??= true;
	return {
		id: options.id,
		model: options.model,
		commands,
		settings,
		max_output_tokens: WEB_SEARCH_MAX_OUTPUT_TOKENS,
	};
}
