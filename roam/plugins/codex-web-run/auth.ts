import { type Context, withTicks } from "@earendil-works/pi-roam/v1";
import type { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import type { ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import type { InterfaceHeld } from "@earendil-works/pi-roam/v1/worker/harness";

// Only a granted provider can choose the destination for its own credentials.
function codexSearchUrl(baseUrl: string | undefined): string {
	const url = new URL(baseUrl?.trim() || "https://chatgpt.com/backend-api");
	if (
		url.protocol !== "https:" ||
		url.username ||
		url.password ||
		url.search ||
		url.hash
	)
		throw new Error("Invalid Codex provider URL");
	let path = url.pathname.replace(/\/+$/, "");
	if (!path) path = "/api/codex";
	else if (path.endsWith("/codex/responses"))
		path = path.slice(0, -"/responses".length);
	else if (path.endsWith("/backend-api") || path.endsWith("/api"))
		path += "/codex";
	url.pathname = path + "/alpha/search";
	return url.href;
}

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
	try {
		const { auth } = await use.authorize({}, context);
		const searchUrl = codexSearchUrl(auth.baseUrl);
		const headers = Object.entries(auth.headers ?? {});
		const header = (name: string) =>
			headers.find(([key]) => key.toLowerCase() === name)?.[1];
		const bearer = header("authorization");
		const token =
			auth.apiKey ||
			(typeof bearer === "string"
				? bearer.match(/^Bearer\s+(.+)$/i)?.[1]
				: undefined);
		if (!token) throw new Error();
		const accountId = header("chatgpt-account-id");
		if (typeof accountId === "string" && accountId)
			return { token, accountId, searchUrl, providerId: target.thing };
		const encoded = token.split(".")[1];
		if (!encoded) throw new Error();
		const claims: unknown = JSON.parse(
			Buffer.from(encoded, "base64url").toString("utf8"),
		);
		if (
			!claims ||
			typeof claims !== "object" ||
			!("https://api.openai.com/auth" in claims)
		)
			throw new Error();
		const identity = claims["https://api.openai.com/auth"];
		if (
			!identity ||
			typeof identity !== "object" ||
			!("chatgpt_account_id" in identity) ||
			typeof identity.chatgpt_account_id !== "string" ||
			!identity.chatgpt_account_id
		)
			throw new Error();
		return {
			token,
			accountId: identity.chatgpt_account_id,
			searchUrl,
			providerId: target.thing,
		};
	} catch {
		context.abortSignal?.throwIfAborted();
		throw new Error(
			"A ChatGPT Codex OAuth sign-in is required. Check the provider in Settings.",
		);
	}
}
