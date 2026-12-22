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
		const limitMessage =
			"Codex tool response exceeded " +
			WEB_SEARCH_MAX_RESPONSE_BYTES +
			" bytes";
		if (error instanceof Error && error.message === limitMessage)
			throw new Error(limitMessage);
		throw new Error("web_run search request failed or was interrupted.");
	}
	context.abortSignal?.throwIfAborted();
	return searchResult(response);
}
