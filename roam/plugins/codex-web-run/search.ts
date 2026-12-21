import type { Context, JsonValue } from "@earendil-works/pi-roam/v1";
import type { CodexCookieStore } from "./cloudflare-cookies.ts";
import { fetchCodexTool } from "./http.ts";
import {
	buildWebSearchRequest,
	normalizeSearchResponse,
	DEFAULT_WEB_SEARCH_MODEL,
	WEB_SEARCH_MAX_RESPONSE_BYTES,
} from "./shared/request.ts";

export async function search(
	params: Record<string, unknown>,
	id: string,
	provider: { token: string; accountId: string; searchUrl: string },
	cookieStore: CodexCookieStore,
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
			headers: new Headers({
				originator: "codex_cli_rs",
				"user-agent":
					"codex_cli_rs/0.0.0 (" +
					process.platform +
					" unknown; " +
					process.arch +
					") unknown",
				version: "0.0.0",
				"content-type": "application/json",
				authorization: "Bearer " + provider.token,
				"chatgpt-account-id": provider.accountId,
			}),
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
	// The backend body becomes Durable state and model-visible diagnostics.
	const redact = (text: string) =>
		response.redact(
			provider.token ? text.replaceAll(provider.token, "[redacted]") : text,
		);
	const responseText = response.text;
	const challenge =
		response.headers.get("cf-mitigated")?.toLowerCase() === "challenge" ||
		(response.headers.get("server")?.toLowerCase() === "cloudflare" &&
			responseText.trimStart().startsWith("<html"));
	if (response.status < 200 || response.status >= 300) {
		if (
			response.status === 403 &&
			(challenge || responseText.toLowerCase().includes("cloudflare"))
		)
			throw new Error(
				"web_run search failed: HTTP 403 Cloudflare challenge. Try again later.",
			);
		if (response.status === 404 && responseText.includes('"Not Found"'))
			throw new Error(
				"web_run search failed: HTTP 404 Not Found (Codex endpoint unavailable for this account/backend)",
			);
		if (
			response.status === 401 ||
			(response.status === 403 &&
				/auth|token|credential|access_enforcement|oauth/i.test(responseText))
		)
			throw new Error(
				"web_run search access was rejected: HTTP " +
					response.status +
					". Ask the user to check credentials and access for the configured provider.",
			);
		throw new Error("web_run search failed: HTTP " + response.status);
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(responseText);
	} catch {
		throw new Error("Web search returned an unreadable response. Try again.");
	}
	const details = normalizeSearchResponse(redactStrings(parsed, redact));
	const text =
		typeof details.output_text === "string" && details.output_text.trim()
			? details.output_text
			: JSON.stringify(details, null, 2);
	return { text, details: jsonValue(details) };
}

function redactStrings(
	value: unknown,
	redact: (text: string) => string,
): unknown {
	if (typeof value === "string") return redact(value);
	if (Array.isArray(value))
		return value.map((item) => redactStrings(item, redact));
	if (value && typeof value === "object")
		return Object.fromEntries(
			Object.entries(value).map(([key, item]) => [
				redact(key),
				redactStrings(item, redact),
			]),
		);
	return value;
}

/** Keep tool details within Durable's persisted JSON contract. */
function jsonValue(value: unknown): JsonValue {
	if (value === null || typeof value === "string" || typeof value === "boolean")
		return value;
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (Array.isArray(value)) return value.map(jsonValue);
	if (value && typeof value === "object") {
		const result: Record<string, JsonValue> = {};
		for (const [key, item] of Object.entries(value))
			if (item !== undefined) result[key] = jsonValue(item);
		return result;
	}
	throw new Error("Tool response contains non-JSON data");
}
