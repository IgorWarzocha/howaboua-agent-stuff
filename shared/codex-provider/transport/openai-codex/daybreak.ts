import { CODEX_CATALOG_VERSION, daybreakProgram } from "../../daybreak.ts";
import type { Api, Model } from "@earendil-works/pi-ai";
import {
	buildCodexModelDiscoveryHeaders,
	extractAccountId,
	osInfoReady,
	resolveCodexUrl,
} from "./headers.ts";
import { resolveCodexUserAgent } from "./user-agent.ts";
import type { AccessPrograms, OpenAICodexStreamOptions } from "./types.ts";

export function observeCatalogMetadata(
	hints: OpenAICodexStreamOptions["catalogHints"],
	headers: unknown,
) {
	if (
		!hints?.observe ||
		!headers ||
		typeof headers !== "object" ||
		Array.isArray(headers)
	)
		return;
	let catalogTag: string | undefined, modelTag: string | undefined;
	for (const [name, value] of Object.entries(headers)) {
		if (
			typeof value !== "string" &&
			typeof value !== "boolean" &&
			typeof value !== "number"
		)
			continue;
		const tag = String(value);
		if (!/^[\t -~]+$/.test(tag)) continue;
		if (name.toLowerCase() === "x-models-etag") catalogTag = tag;
		if (name.toLowerCase() === "x-model-etag") modelTag = tag;
	}
	hints.observe(catalogTag, modelTag);
}

// Discovery uses the same resolved route, credentials and headers as the turn.
// Neither aliases nor model names establish caller eligibility.
export async function resolveDaybreakAccess(
	model: Model<Api>,
	options: OpenAICodexStreamOptions,
	enabled: boolean | null,
	modelId = model.id,
): Promise<AccessPrograms | undefined> {
	if (options.signal?.aborted) throw new Error("Request was aborted");
	const token = options.apiKey;
	if (!token) throw new Error("No Codex credentials available");
	await osInfoReady;
	const headers = buildCodexModelDiscoveryHeaders(
		model.headers,
		options.headers,
		extractAccountId(token),
		token,
		resolveCodexUserAgent(options.identity),
	);
	const url = new URL(resolveCodexUrl(model.baseUrl));
	url.pathname = url.pathname.replace(/\/responses$/, "/models");
	url.searchParams.set("client_version", CODEX_CATALOG_VERSION);
	const cyber = await daybreakProgram(
		url.toString(),
		headers,
		options,
		modelId,
		enabled,
		options.catalogHints,
	);
	if (enabled && !cyber)
		throw new Error(
			`Daybreak support for model ${modelId} could not be confirmed by the connected server. Turn Daybreak off in /openai-codex OpenAI settings, or choose a compatible model and server.`,
		);
	return cyber ? { cyber } : undefined;
}
