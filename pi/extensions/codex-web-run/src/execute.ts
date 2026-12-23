import { randomUUID } from "node:crypto";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { codexLoginDiagnostic } from "./shared/codex-runtime/auth-diagnostics.ts";
import { resolveProvider } from "./shared/codex-runtime/resolve.ts";
import { codexToolProviderHeaders } from "./shared/codex-http/auth.ts";
import { searchResult, type WebRunOutput } from "./shared/response.ts";
import type { WebSearchToolOptions } from "./contract.js";
import {
	buildWebSearchRequest,
	DEFAULT_WEB_SEARCH_MODEL,
	WEB_SEARCH_MAX_RESPONSE_BYTES,
} from "./shared/request.js";

export interface WebRunExecutionResult {
	text: string;
	details: WebRunOutput;
}

function supportsNativeWebSearch(model: ExtensionContext["model"]): boolean {
	const api = (model?.api ?? "").trim().toLowerCase();
	return (
		api.includes("responses") &&
		((model?.provider ?? "").trim().toLowerCase() === "openai-codex" ||
			api === "openai-codex-responses")
	);
}

export function supportsExecutableWebSearch(
	model: ExtensionContext["model"],
	options: WebSearchToolOptions,
): boolean {
	return (
		supportsNativeWebSearch(model) ||
		Boolean(options.allowConfiguredProvider?.(model)) ||
		options.allowCodexProviderFallback === true
	);
}

function configuredModel(options: WebSearchToolOptions): string | undefined {
	const value =
		typeof options.model === "function" ? options.model() : options.model;
	return value ?? (process.env["PI_CODEX_MODEL"]?.trim() || undefined);
}

export async function executeCodexWebSearch(
	params: Record<string, unknown>,
	ctx: ExtensionContext,
	signal: AbortSignal | undefined | null,
	options: WebSearchToolOptions = {},
): Promise<WebRunExecutionResult> {
	const { readCodexToolRouteConfig, resolveCodexToolModel } =
		await import("./shared/codex-runtime/config.ts");
	const routeConfig = readCodexToolRouteConfig();
	const provider = await resolveProvider(ctx, options, routeConfig);
	const { fetchCodexTool } = await import("./shared/codex-runtime/http.ts");
	const body = buildWebSearchRequest(params, {
		id:
			ctx.sessionManager?.getSessionId?.() || options.sessionId || randomUUID(),
		model:
			provider.route === "configured-responses"
				? (provider.model ?? DEFAULT_WEB_SEARCH_MODEL)
				: resolveCodexToolModel(
						routeConfig,
						ctx.model,
						configuredModel(options) ?? DEFAULT_WEB_SEARCH_MODEL,
					),
	});
	const response = await fetchCodexTool(provider.searchUrl, {
		authProvider: provider.authProvider,
		method: "POST",
		headers: codexToolProviderHeaders(provider),
		body: JSON.stringify(body),
		...(signal ? { signal } : {}),
		maxResponseBytes: WEB_SEARCH_MAX_RESPONSE_BYTES,
	});
	return searchResult(
		response,
		provider.route === "openai-codex" &&
			provider.authProvider === "openai-codex"
			? () => codexLoginDiagnostic(true)
			: undefined,
	);
}
