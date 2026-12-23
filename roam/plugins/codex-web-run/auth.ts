import { type Context, withTicks } from "@earendil-works/pi-roam/v1";
import type { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import type { ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import type { InterfaceHeld } from "@earendil-works/pi-roam/v1/worker/harness";

import { accountIdFromAuth, bearerToken } from "./shared/codex-http/auth.ts";
import {
	resolveCodexApiProviderBaseUrl,
	resolveCodexSearchUrl,
} from "./shared/codex-http/urls.ts";

export async function authorizeCodex(
	held: readonly InterfaceHeld<typeof ModelProvider>[],
	api: ToolExecutionApi,
	context: Context,
) {
	const current = (await api.agent(context)).model?.provider;
	const providers = held.filter(
		(item) =>
			item.granted.has("use") &&
			item.ref.state.value.kind === "live" &&
			item.ref.info.value.providerType === "openai-codex" &&
			item.ref.info.value.method === "oauth",
	);
	const target =
		providers.find((item) => item.thing === current) ??
		providers.find(
			(item) => item.kind === "howaboua.openai-responses.provider",
		) ??
		providers[0];
	const use = target && withTicks(target.ref, "use");
	if (!use) throw new Error("Connect an OpenAI Codex provider in Settings.");
	let authorization;
	try {
		authorization = await use.authorize({}, context);
	} catch {
		context.abortSignal?.throwIfAborted();
		throw new Error(
			"Codex authorization failed. Check the provider in Settings.",
		);
	}
	const { auth } = authorization;
	const searchUrl = resolveCodexSearchUrl(
		resolveCodexApiProviderBaseUrl(auth.baseUrl),
	);
	const token = auth.apiKey || bearerToken(auth.headers);
	if (!token)
		throw new Error("Missing Codex OAuth token. Sign in again in Settings.");
	const accountId = accountIdFromAuth(token, auth.headers);
	if (!accountId)
		throw new Error("Missing ChatGPT account ID. Sign in again in Settings.");
	return { token, accountId, searchUrl, providerId: target.thing };
}
