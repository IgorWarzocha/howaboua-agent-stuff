import type { Context } from "@earendil-works/pi-roam/v1";
import type { ChatGptCloudflareCookieStore } from "./shared/codex-http/cloudflare-cookies.ts";
import { fetchCodexTool } from "./shared/codex-http/http.ts";
import {
	buildWebSearchRequest,
	DEFAULT_WEB_SEARCH_MODEL,
	WEB_SEARCH_MAX_RESPONSE_BYTES,
} from "./shared/request.ts";
import { codexToolProviderHeaders } from "./shared/codex-http/auth.ts";
import { searchResult } from "./shared/response.ts";

// Never relay arbitrary fetch errors: they can include URLs or credentials.
const safeErrors = new Set([
	"Codex tool response exceeded " + WEB_SEARCH_MAX_RESPONSE_BYTES + " bytes",
	"Codex tool request refused an invalid or insecure redirect",
	"Codex tool request refused redirect outside ChatGPT",
	"Codex tool request refused cross-origin body redirect",
	"Codex tool request exceeded 10 redirects",
]);

export async function search(
	params: Record<string, unknown>,
	id: string,
	provider: { token: string; accountId: string; searchUrl: string },
	cookieStore: ChatGptCloudflareCookieStore,
	context: Context,
) {
	context.abortSignal?.throwIfAborted();
	const body = buildWebSearchRequest(params, {
		id,
		model: process.env["PI_CODEX_MODEL"]?.trim() || DEFAULT_WEB_SEARCH_MODEL,
	});
	let response;
	try {
		response = await fetchCodexTool(provider.searchUrl, {
			method: "POST",
			headers: codexToolProviderHeaders(provider, "unknown"),
			body: JSON.stringify(body),
			...(context.abortSignal ? { signal: context.abortSignal } : {}),
			maxResponseBytes: WEB_SEARCH_MAX_RESPONSE_BYTES,
			cookieStore,
		});
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		if (error instanceof Error && safeErrors.has(error.message))
			throw new Error(error.message);
		const cause = error instanceof Error ? (error.cause ?? error) : error;
		if (cause && typeof cause === "object" && "code" in cause) {
			switch (cause.code) {
				case "ENOTFOUND":
				case "EAI_AGAIN":
					throw new Error("Web search failed: DNS lookup failed.");
				case "ETIMEDOUT":
				case "UND_ERR_CONNECT_TIMEOUT":
				case "UND_ERR_HEADERS_TIMEOUT":
				case "UND_ERR_BODY_TIMEOUT":
					throw new Error("Web search timed out.");
				case "ECONNREFUSED":
				case "ECONNRESET":
					throw new Error("Web search connection failed: " + cause.code);
			}
		}
		throw new Error("web_run search request failed or was interrupted.");
	}
	context.abortSignal?.throwIfAborted();
	return searchResult(response);
}
