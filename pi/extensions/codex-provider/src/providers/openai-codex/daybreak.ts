import { daybreakProgram } from "../../shared/daybreak.ts";
import type { Api, Model } from "@earendil-works/pi-ai";
import {
	buildCodexModelDiscoveryHeaders,
	extractAccountId,
	osInfoReady,
	resolveCodexUrl,
} from "./headers.ts";
import { resolveCodexUserAgent } from "./user-agent.ts";
import type { AccessPrograms, OpenAICodexStreamOptions } from "./types.ts";

// Discovery uses the same resolved route, credentials and headers as the turn.
// Neither aliases nor model names establish caller eligibility.
export async function resolveDaybreakAccess(
	model: Model<Api>,
	options: OpenAICodexStreamOptions,
	enabled: boolean,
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
	url.searchParams.set("client_version", "0.162.0");
	const cyber = await daybreakProgram(
		url.toString(),
		headers,
		options,
		modelId,
		enabled,
	);
	if (enabled && !cyber)
		throw new Error(
			`Daybreak support for model ${modelId} could not be confirmed by the connected server. Turn Daybreak off in /openai-codex OpenAI settings, or choose a compatible model and server.`,
		);
	return cyber ? { cyber } : undefined;
}
