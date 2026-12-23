import type { Api, Model } from "@earendil-works/pi-ai";
import type { CodexAttemptTiming } from "../diagnostic-timing.ts";
import { DEFAULT_SSE_HEADER_TIMEOUT_MS } from "../constants.ts";
import { codexRetryAfterDeadline, parseErrorResponse } from "../errors.ts";
import {
	CODEX_TURN_STATE_HEADER,
	withCodexTurnStateHeader,
	type CodexTurnState,
} from "../turn-state.ts";
import { createCodexHttpError } from "../stream-events.ts";
import { serializeCodexRequest } from "../request-serialization.ts";
import {
	combineAbortSignals,
	compressRequestBodyZstd,
	createSSEHeaderTimeout,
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

export async function openCodexSSE<TApi extends Api>(
	model: Model<TApi>,
	body: string | Uint8Array,
	baseHeaders: Headers,
	options: OpenAICodexStreamOptions | undefined,
	turnState: CodexTurnState | undefined,
	startAttempt: () => CodexAttemptTiming,
): Promise<Response> {
	// The logical stream loop owns retries, including failures before headers.
	if (options?.signal?.aborted) throw new Error("Request was aborted");
	const timeoutMs =
		normalizeTimeoutMs(options?.timeoutMs, "timeoutMs") ??
		DEFAULT_SSE_HEADER_TIMEOUT_MS;
	const timing = startAttempt();
	const headerTimeout =
		timeoutMs > 0 ? createSSEHeaderTimeout(timeoutMs) : undefined;
	const combinedSignal = combineAbortSignals([
		options?.signal,
		headerTimeout?.signal,
	]);
	let response: Response;
	try {
		timing.sent();
		response = await (options?.fetch ?? fetch)(resolveCodexUrl(model.baseUrl), {
			method: "POST",
			headers: withCodexTurnStateHeader(baseHeaders, turnState),
			body,
			signal: combinedSignal.signal,
		});
	} catch (error) {
		combinedSignal.cleanup();
		timing.finish(options?.signal?.aborted ? "aborted" : "failed");
		const timeoutError = headerTimeout?.error();
		if (timeoutError && !options?.signal?.aborted) throw timeoutError;
		if (
			error instanceof Error &&
			(error.name === "AbortError" || error.message === "Request was aborted")
		) {
			throw new Error("Request was aborted");
		}
		throw error;
	} finally {
		headerTimeout?.clear();
	}

	try {
		// Capture the deadline before reading the body or notifying response hooks.
		const retryAfter = codexRetryAfterDeadline(
			response.headers.get("retry-after"),
			response.headers.get("retry-after-ms"),
		);
		if (response.ok)
			turnState?.capture(response.headers.get(CODEX_TURN_STATE_HEADER));
		await options?.onResponse?.(
			{ status: response.status, headers: headersToRecord(response.headers) },
			model,
		);
		if (response.ok) return response;

		const info = await parseErrorResponse(response, combinedSignal.signal);
		const message = info.friendlyMessage || info.message;
		const error = createCodexHttpError(
			message,
			info.code,
			response.status,
			retryAfter,
			info.audio,
		);
		timing.finish("failed");
		throw error;
	} finally {
		combinedSignal.cleanup();
	}
}
