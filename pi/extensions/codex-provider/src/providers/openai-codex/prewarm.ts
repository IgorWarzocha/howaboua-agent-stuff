import type { Api, Model } from "@earendil-works/pi-ai";
import { assertRemoteDeliveryPairs } from "../../adapter/protected-delivery/protected-delivery-protocol.ts";
import {
	hasRemoteCompactionV2Input,
	withRemoteCompactionV2Feature,
} from "../openai-responses/compaction-v2-feature.ts";
import { codexCacheSessionId } from "./cache-session.ts";
import { noThrowCodexDiagnosticsSink } from "./diagnostic-failure.ts";
import {
	buildWebSocketHeaders,
	extractAccountId,
	resolveCodexWebSocketUrl,
} from "./headers.ts";
import { applyResponsesLiteWebSocketMetadata } from "../../shared/responses-lite.ts";
import { CodexProtocolError } from "./stream-events.ts";
import { getEffectiveCodexTransport } from "./transport/request.ts";
import { type CodexTurnState, withCodexTurnState } from "./turn-state.ts";
import type {
	CodexDiagnosticsSink,
	CodexPrewarmDiagnostics,
	CodexPrewarmResult,
	OpenAICodexStreamOptions,
	ResponsesBody,
} from "./types.ts";
import { resolveCodexUserAgent } from "./user-agent.ts";
import { isWebSocketUpgradeRequiredError } from "./websocket-connection.ts";
import { WebSocketMessageTooBigError } from "./websocket-size.ts";
import { prewarmWebSocket } from "./websocket-stream.ts";
import { recordWebSocketSseFallback } from "./websocket.ts";

/** Sends a finished request body ahead of, or between, real responses. */
export async function prewarmPreparedOpenAICodexWebSocket<TApi extends Api>(
	model: Model<TApi>,
	body: ResponsesBody,
	options: OpenAICodexStreamOptions,
	responsesLite: boolean,
	deps: {
		turnState?: CodexTurnState | undefined;
		getDiagnostics?: (() => CodexDiagnosticsSink | undefined) | undefined;
		preserveContinuation?: boolean | undefined;
		generate?: boolean | undefined;
		prewarmDiagnostics?: CodexPrewarmDiagnostics | undefined;
		validateRequest?:
			| ((body: ResponsesBody, responsesLite: boolean) => Promise<void>)
			| undefined;
	},
): Promise<CodexPrewarmResult | undefined> {
	const cacheSessionId = codexCacheSessionId(options);
	if (!options.apiKey || !cacheSessionId) return;
	const transport = getEffectiveCodexTransport(
		options.transport,
		cacheSessionId,
	);
	if (
		transport === "sse" ||
		(transport === "websocket" && !deps.preserveContinuation)
	)
		return;
	if (assertRemoteDeliveryPairs(body.input) > 0 && !deps.validateRequest)
		throw new Error(
			"Remote delivery requires its session validation before prewarm",
		);
	await deps.validateRequest?.(body, responsesLite);
	const accountId = extractAccountId(options.apiKey);

	const requestHeaders = hasRemoteCompactionV2Input(body.input)
		? withRemoteCompactionV2Feature(options.headers)
		: options.headers;
	const headers = buildWebSocketHeaders(
		model.headers,
		requestHeaders,
		accountId,
		options.apiKey,
		cacheSessionId,
		body,
		resolveCodexUserAgent(options.identity),
	);
	const turnState = deps.preserveContinuation ? undefined : deps.turnState;
	const websocketBody = withCodexTurnState(
		responsesLite ? applyResponsesLiteWebSocketMetadata(body) : body,
		turnState,
	);
	const sink = noThrowCodexDiagnosticsSink(deps.getDiagnostics?.());
	let localRequestId: string | undefined;
	const diagnostics: CodexDiagnosticsSink | undefined = sink
		? (event) => {
				localRequestId = event.requestId;
				sink(event);
			}
		: undefined;
	try {
		return await prewarmWebSocket(
			model,
			resolveCodexWebSocketUrl(model.baseUrl),
			websocketBody,
			headers,
			accountId,
			options,
			turnState,
			diagnostics,
			deps.preserveContinuation,
			deps.prewarmDiagnostics,
			deps.generate,
		);
	} catch (error) {
		if (
			!options.signal?.aborted &&
			!(error instanceof CodexProtocolError) &&
			(isWebSocketUpgradeRequiredError(error) ||
				error instanceof WebSocketMessageTooBigError)
		) {
			recordWebSocketSseFallback(cacheSessionId);
			diagnostics?.({
				type: "fallback",
				lane: "prewarm",
				requestId: localRequestId,
				from: "websocket",
				to: "sse",
				reason: isWebSocketUpgradeRequiredError(error)
					? "upgrade_required"
					: "message_too_big",
			});
			return;
		}
		throw error;
	}
}
