import type { Api, Model } from "@earendil-works/pi-ai";
import type { CodexAttemptTiming } from "../diagnostic-timing.ts";
import { DEFAULT_STREAM_IDLE_TIMEOUT_MS } from "../constants.ts";
import {
	codexRetryAfterDeadline,
	parseCodexErrorBody,
	parseErrorResponse,
} from "../errors.ts";
import {
	CODEX_TURN_STATE_HEADER,
	withCodexTurnStateHeader,
	type CodexTurnState,
} from "../turn-state.ts";
import type { CodexRecoveryBudget } from "./recovery-budget.ts";
import { CodexProtocolError, createCodexHttpError } from "../stream-events.ts";
import { serializeCodexRequest } from "../request-serialization.ts";
import {
	combineAbortSignals,
	compressRequestBodyZstd,
	createSSESetupTimeout,
	normalizeTimeoutMs,
} from "../sse.ts";
import { resolveCodexUrl, headersToRecord } from "../headers.ts";
import type { OpenAICodexStreamOptions, ResponsesBody } from "../types.ts";

export function encodeCodexSSE(body: ResponsesBody, baseHeaders: Headers) {
	const json = serializeCodexRequest(body);
	const compressed = compressRequestBodyZstd(json);
	const headers = new Headers(baseHeaders);
	if (compressed) headers.set("content-encoding", "zstd");
	return {
		data: compressed ?? json,
		headers,
		bytes: Buffer.byteLength(json, "utf8"),
	};
}

// Fetch can fail after connection establishment too. Only positively identified
// DNS/connect failures qualify for Codex's separate network reconnect loop.
function failedToConnect(error: unknown): boolean {
	if (error instanceof AggregateError)
		return error.errors.length > 0 && error.errors.every(failedToConnect);
	if (!(error instanceof Error && "code" in error)) return false;
	if (error.code === "UND_ERR_CONNECT_TIMEOUT") return true;
	if (!("syscall" in error)) return false;
	return (
		(error.syscall === "getaddrinfo" &&
			(error.code === "ENOTFOUND" || error.code === "EAI_AGAIN")) ||
		(error.syscall === "connect" &&
			["ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "ETIMEDOUT"].includes(
				String(error.code),
			))
	);
}

export class CodexConnectionFailed extends Error {}

function classifyFetchFailure(error: unknown) {
	const cause = error instanceof TypeError && error.cause ? error.cause : error;
	if (failedToConnect(cause))
		return new CodexConnectionFailed("Codex connection failed", {
			cause: error,
		});
	if (
		cause instanceof Error &&
		"code" in cause &&
		[
			"ECONNRESET",
			"EPIPE",
			"ETIMEDOUT",
			"UND_ERR_SOCKET",
			"UND_ERR_HEADERS_TIMEOUT",
		].includes(String(cause.code))
	)
		return error;
	if (error instanceof Error && error.name === "TimeoutError") return error;
	return undefined;
}

const HTTP_REQUEST_RETRIES = 4;

export async function openCodexSSE<TApi extends Api>(
	model: Model<TApi>,
	body: string | Uint8Array,
	baseHeaders: Headers,
	options: OpenAICodexStreamOptions | undefined,
	turnState: CodexTurnState | undefined,
	recovery: CodexRecoveryBudget,
	startAttempt: () => CodexAttemptTiming,
	recordRetry: (error: unknown, delayMs: number | undefined) => void,
): Promise<Response> {
	const url = resolveCodexUrl(model.baseUrl);
	const timeoutMs =
		normalizeTimeoutMs(options?.timeoutMs, "timeoutMs") ??
		DEFAULT_STREAM_IDLE_TIMEOUT_MS;
	// The HTTP layer retries dispatch, never a body that started streaming.
	// A 429 goes directly to the stream policy. Explicit no-retry hosts stay bounded.
	const retries = options?.maxRetries === 0 ? 0 : HTTP_REQUEST_RETRIES;
	for (let attempt = 0; ; attempt++) {
		if (options?.signal?.aborted) throw new Error("Request was aborted");
		const timing = startAttempt();
		const timeout =
			timeoutMs > 0 ? createSSESetupTimeout(timeoutMs) : undefined;
		const combined = combineAbortSignals([options?.signal, timeout?.signal]);
		let failure: unknown;
		try {
			timing.sent();
			let response: Response | undefined;
			try {
				response = await (options?.fetch ?? fetch)(url, {
					method: "POST",
					headers: withCodexTurnStateHeader(baseHeaders, turnState),
					body,
					signal: combined.signal,
				});
			} catch (error) {
				failure = timeout?.error() ?? classifyFetchFailure(error);
				if (!failure || options?.signal?.aborted) throw error;
			}
			if (response) {
				const retryAfter = codexRetryAfterDeadline(
					response.headers.get("retry-after"),
				);
				if (response.ok) {
					timeout?.clear();
					turnState?.capture(response.headers.get(CODEX_TURN_STATE_HEADER));
					options?.catalogHints?.observe?.(
						response.headers.get("x-models-etag") ?? undefined,
						response.headers.get("x-model-etag") ?? undefined,
					);
				}
				try {
					await options?.onResponse?.(
						{
							status: response.status,
							headers: headersToRecord(response.headers),
						},
						model,
					);
				} catch (error) {
					void response.body?.cancel().catch(() => {});
					throw new CodexProtocolError("Codex response observer failed", {
						cause: error,
					});
				}
				if (response.ok) return response;
				// A missing or stalled diagnostic body must not hide HTTP status or advice.
				const info = await parseErrorResponse(response, combined.signal).catch(
					() =>
						parseCodexErrorBody(
							"",
							response.status,
							Object.fromEntries(response.headers.entries()),
							response.statusText || "Request failed",
						),
				);
				const message = info.friendlyMessage || info.message;
				if (
					response.status < 500 ||
					response.status >= 600 ||
					attempt >= retries
				) {
					throw createCodexHttpError(
						message,
						info.code,
						response.status,
						retryAfter,
						info.audio,
					);
				}
				// Upstream applies 5xx retry before translating service-specific codes.
				failure = createCodexHttpError(
					message,
					undefined,
					response.status,
					retryAfter,
				);
			}
		} finally {
			timeout?.clear();
			combined.cleanup();
		}
		if (options?.signal?.aborted) throw new Error("Request was aborted");
		if (attempt >= retries) throw failure;
		timing.finish("failed");
		const plan = recovery.planRetry(failure, attempt + 1);
		if (!plan.rejection) recordRetry(failure, plan.delayMs);
		await recovery.waitBeforeRetry(failure, plan);
	}
}
