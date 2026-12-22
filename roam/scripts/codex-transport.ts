import {
	registerSessionResourceCleanup,
	type Provider,
} from "@earendil-works/pi-ai";
import { createCodexTransportStream } from "../../pi/extensions/codex-provider/src/providers/openai-codex/transport-recovery.ts";
import { buildRequestBody } from "../../pi/extensions/codex-provider/src/providers/openai-codex/request-body.ts";
import {
	closeOpenAICodexWebSocketSessions,
	isWebSocketSseFallbackActive,
} from "../../pi/extensions/codex-provider/src/providers/openai-codex/websocket.ts";
import type {
	OpenAICodexStreamOptions,
	ResponsesBody,
} from "../../pi/extensions/codex-provider/src/providers/openai-codex/types.ts";
import { prewarmPreparedOpenAICodexWebSocket } from "../../pi/extensions/codex-provider/src/providers/openai-codex/prewarm.ts";
import { codexCacheKeepaliveSocketSessionId } from "../../pi/extensions/codex-provider/src/providers/openai-codex/websocket-stream.ts";
import { extractAccountId } from "../../pi/extensions/codex-provider/src/providers/openai-codex/headers.ts";
import { priceGeneratedPrewarm } from "../../pi/extensions/codex-provider/src/providers/openai-codex/usage.ts";
import { createCodexTurnState } from "../../pi/extensions/codex-provider/src/providers/openai-codex/turn-state.ts";
import { normalizeResponsesToolHistory } from "../../pi/extensions/codex-provider/src/providers/openai-responses/tool-history.ts";
import {
	normalizeCodexConfigurationUpdates,
	supportsCodexReasoningUpdates,
} from "../../pi/extensions/codex-provider/src/adapter/reasoning-updates.ts";
import {
	prepareResponsesLiteInputImages,
	SAFE_SQUARE_DIMENSION,
} from "../../pi/extensions/codex-provider/src/providers/openai-codex/responses-lite-images.ts";
import { isResponsesLiteCompatibleBody } from "../../pi/extensions/codex-provider/src/shared/responses-lite.ts";
import type {
	ImageProcessor,
	EntryId,
} from "@earendil-works/pi-roam/v1/worker";
export { prepareRequestAudioInput } from "../../pi/extensions/codex-provider/src/providers/openai-codex/audio-input.ts";
export { isWebSocketSseFallbackActive };

const MAX_TRACKED_RUNS = 256;
const turns = new Map<
	string,
	{
		first: EntryId;
		state: ReturnType<typeof createCodexTurnState>;
		prewarmed: boolean;
	}
>();
type SentRequest = {
	model: Parameters<Provider["stream"]>[0];
	body: ResponsesBody;
	responsesLite: boolean;
	headers: OpenAICodexStreamOptions["headers"];
	accountId: string;
};
/** Each session's last full request, for a refresh while it is idle. */
const sent = new Map<string, SentRequest>();
registerSessionResourceCleanup((sessionId) => {
	if (sessionId) {
		turns.delete(sessionId);
		sent.delete(sessionId);
		closeOpenAICodexWebSocketSessions(
			codexCacheKeepaliveSocketSessionId(sessionId),
		);
	} else {
		turns.clear();
		sent.clear();
	}
	closeOpenAICodexWebSocketSessions(sessionId);
});

export function beginCodexRun(sessionId: string, first: EntryId) {
	const current = turns.get(sessionId);
	turns.delete(sessionId);
	turns.set(
		sessionId,
		current?.first === first
			? current
			: { first, state: createCodexTurnState(), prewarmed: false },
	);
	if (turns.size > MAX_TRACKED_RUNS) {
		const oldest = turns.keys().next();
		if (!oldest.done) turns.delete(oldest.value);
	}
}

/** Warm a new turn's prompt, as Codex does, and remember what was sent. */
async function beforeRequestSend(
	model: SentRequest["model"],
	body: ResponsesBody,
	options: OpenAICodexStreamOptions | undefined,
	responsesLite: boolean,
) {
	const { sessionId, apiKey } = options ?? {};
	if (!options || !sessionId || !apiKey || options.cacheRetention === "none")
		return;
	sent.delete(sessionId);
	if (!body.previous_response_id)
		sent.set(sessionId, {
			model,
			body,
			responsesLite,
			headers: options.headers ? { ...options.headers } : undefined,
			accountId: extractAccountId(apiKey),
		});
	if (sent.size > MAX_TRACKED_RUNS) {
		const oldest = sent.keys().next();
		if (!oldest.done) sent.delete(oldest.value);
	}
	const turn = turns.get(sessionId);
	if (!turn || turn.prewarmed) return;
	turn.prewarmed = true;
	try {
		await prewarmPreparedOpenAICodexWebSocket(
			model,
			body,
			options,
			responsesLite,
			{ turnState: turn.state },
		);
	} catch (error) {
		// The request itself still runs, with its own retries and fallback.
		if (!options.signal?.aborted) console.error("Codex prewarm failed", error);
	}
}

/** The run ended: keep its request from later mutation until a refresh needs it. */
export function holdCodexRequest(sessionId: string) {
	const request = sent.get(sessionId);
	if (request)
		sent.set(sessionId, { ...request, body: structuredClone(request.body) });
	return !!request;
}

/**
 * Repeats a session's last request on a socket of its own, so the conversation's
 * response chain stays as it was. Undefined: nothing to repeat for this account.
 */
export async function refreshCodexCache(
	model: SentRequest["model"],
	options: OpenAICodexStreamOptions,
	rewrite: (body: ResponsesBody) => Promise<ResponsesBody>,
) {
	const { sessionId, apiKey } = options;
	const request = sessionId ? sent.get(sessionId) : undefined;
	if (
		!request ||
		!apiKey ||
		request.model.id !== model.id ||
		request.model.baseUrl !== model.baseUrl ||
		request.accountId !== extractAccountId(apiKey)
	)
		return;
	const body = await rewrite(request.body);
	const result = await prewarmPreparedOpenAICodexWebSocket(
		model,
		body,
		{ ...options, ...(request.headers ? { headers: request.headers } : {}) },
		request.responsesLite,
		{ preserveContinuation: true, generate: true },
	);
	return (
		result?.usage &&
		priceGeneratedPrewarm(
			model,
			result.usage,
			body.service_tier as Parameters<typeof priceGeneratedPrewarm>[2],
		)
	);
}

export async function prepareLiteImages(
	body: unknown,
	images: ImageProcessor,
	sessionId: string | undefined,
) {
	if (!isResponsesLiteCompatibleBody(body)) return body;
	const input = await prepareResponsesLiteInputImages(
		body.input,
		sessionId,
		async (bytes, mime, limits) => {
			// Durable reports dimensions only on resize. If the image fits this square,
			// even a full grid fits; otherwise recover the original aspect ratio before
			// applying the shared patch limit, keeping wide images at their full size.
			if (
				limits.maxWidth <= SAFE_SQUARE_DIMENSION &&
				limits.maxHeight <= SAFE_SQUARE_DIMENSION
			)
				return images.prepare(bytes, mime, limits);
			const square = await images.prepare(bytes, mime, {
				...limits,
				maxWidth: SAFE_SQUARE_DIMENSION,
				maxHeight: SAFE_SQUARE_DIMENSION,
			});
			if (!square?.resized) return square;
			const result = await images.prepare(bytes, mime, limits);
			return (
				result && { ...result, ...(result.resized?.to ?? square.resized.from) }
			);
		},
	);
	return { ...body, input };
}

export type TransportDiagnostics = {
	websocket?: boolean;
	sse?: boolean;
	retries?: number;
	fallback?: boolean;
};
export function codexTransport(
	responsesLite: boolean,
	diagnostics: TransportDiagnostics | undefined,
): Pick<Provider, "stream" | "streamSimple"> {
	const stream = (
		model: Parameters<Provider["stream"]>[0],
		context: Parameters<Provider["stream"]>[1],
		options?: OpenAICodexStreamOptions,
	) => {
		return createCodexTransportStream(model, context, options, {
			responsesLite,
			turnState: options?.sessionId
				? turns.get(options.sessionId)?.state
				: undefined,
			beforeRequestSend: (model, _context, body, options, lite) =>
				beforeRequestSend(model, body, options, lite),
			getDiagnostics: () =>
				diagnostics
					? (event) => {
							if (event.type === "request") diagnostics[event.transport] = true;
							if (event.type === "fallback") diagnostics.fallback = true;
							if (event.type === "retry")
								diagnostics.retries = (diagnostics.retries ?? 0) + 1;
						}
					: undefined,
			async prepareRequestBody(model, context, options, _lite, resolved) {
				let body = buildRequestBody(model, context, options, resolved);
				const next = await options?.onPayload?.(body, model);
				if (next !== undefined) body = next as ResponsesBody;
				if (!body.previous_response_id) {
					const input = normalizeResponsesToolHistory(body.input ?? []);
					if (input !== body.input) body = { ...body, input };
				}
				return normalizeCodexConfigurationUpdates(
					body,
					supportsCodexReasoningUpdates(model),
				);
			},
		});
	};
	const streamSimple: typeof stream = (model, context, options) =>
		stream(
			model,
			context,
			model.reasoning &&
				options?.reasoning === undefined &&
				options?.reasoningEffort === undefined
				? { ...options, reasoningEffort: "none" }
				: options,
		);
	return {
		stream: (model, context, options) =>
			stream(model, context, options as OpenAICodexStreamOptions),
		streamSimple,
	};
}
