import { effectiveCodexEffort } from "../reasoning-updates.ts";
import { supportsCodexReasoningUpdates } from "../model-identity.ts";
import {
	createCodexRequestTiming,
	type CodexAttemptTiming,
} from "./diagnostic-timing.ts";
import { codexRequestDiagnostics } from "./diagnostic-request.ts";
import {
	appendAssistantMessageDiagnostic,
	createAssistantMessageDiagnostic,
	createAssistantMessageEventStream,
	type Api,
	type AssistantMessage,
	type AssistantMessageEventStream,
	type Model,
	type TranscriptContext,
} from "@earendil-works/pi-ai";
import {
	DEFAULT_STREAM_IDLE_TIMEOUT_MS,
	DEFAULT_WEBSOCKET_FALLBACK_COOLDOWN_MS,
} from "./constants.ts";
import {
	buildProviderErrorMessage,
	createErrorMessage,
	NonRetryableProviderError,
} from "./errors.ts";
import { resolveCodexWebSocketUrl } from "./headers.ts";
import {
	codexDiagnosticsFailure,
	noThrowCodexDiagnosticsSink,
} from "./diagnostic-failure.ts";
import { normalizeTimeoutMs, parseSSE, sleep } from "./sse.ts";
import {
	assertSuccessfulCodexOutput,
	codexAudioRejection,
	CodexProtocolError,
	codexStreamRetryAfterDeadline,
	isCodexApiError,
	isCodexConnectionLimitError,
	isCodexServerDirectedError,
	isRetryableCodexStreamError,
	processCodexResponsesStream,
} from "./stream-events.ts";
import { withCodexTurnState } from "./turn-state.ts";
import type {
	CodexDiagnosticsLane,
	CodexDiagnosticsSink,
	CodexProviderStreamOptions,
} from "./types.ts";
import { createInitialAssistantMessage } from "./types.ts";
import { finalizeUsage } from "./usage.ts";
import {
	recordWebSocketSseFallback,
	validateWebSocketTimeoutOptions,
} from "./websocket.ts";
import {
	isPermanentWebSocketError,
	isWebSocketConnectionError,
	isWebSocketSizeClose,
	isWebSocketUnauthorizedError,
	isWebSocketUpgradeRequiredError,
} from "./websocket-connection.ts";
import { processWebSocketStream } from "./websocket-stream.ts";
import { WebSocketMessageTooBigError } from "./websocket-size.ts";
import { recordCanonicalSessionResponse } from "./session-continuity.ts";
import {
	CodexRecoveryBudget,
	codexStreamMaxRetries,
} from "./transport/recovery-budget.ts";
import {
	CodexTransportRequest,
	type CodexTransportRecoveryDependencies,
} from "./transport/request.ts";
import {
	CodexConnectionFailed,
	encodeCodexSSE,
	openCodexSSE,
} from "./transport/sse-request.ts";
import { AudioRecovery } from "./transport/audio-recovery.ts";

function recordUsage(
	record: CodexDiagnosticsSink | undefined,
	lane: Exclude<CodexDiagnosticsLane, "prewarm">,
	transport: "websocket" | "sse",
	output: AssistantMessage,
): void {
	record?.({
		type: "usage",
		lane,
		transport,
		inputTokens: output.usage.input,
		cachedInputTokens: output.usage.cacheRead,
		cacheWriteInputTokens: output.usage.cacheWrite,
		outputTokens: output.usage.output,
	});
}

function isTooLarge(error: unknown): boolean {
	return (
		error instanceof WebSocketMessageTooBigError || isWebSocketSizeClose(error)
	);
}

/** Whether asking again can help: no refusal and no size limit. */
function isTransientInterruption(error: unknown): boolean {
	return (
		!(error instanceof NonRetryableProviderError) &&
		!isTooLarge(error) &&
		(isCodexApiError(error) || !isPermanentWebSocketError(error)) &&
		isRetryableCodexStreamError(error)
	);
}

export function createCodexTransportStream<TApi extends Api>(
	model: Model<TApi>,
	context: TranscriptContext,
	options: CodexProviderStreamOptions | undefined,
	deps: CodexTransportRecoveryDependencies,
): AssistantMessageEventStream {
	const request = new CodexTransportRequest(model, context, options, deps);
	const { preferredTransport, effectiveTransport, effectiveOptions } = request;
	const stream = createAssistantMessageEventStream();
	// The consumer retains partial tool calls while we retry. A new attempt
	// cannot retract those proposals and would restart the idle deadline.
	let proposedTool = false;
	const progress: Pick<AssistantMessageEventStream, "push"> = {
		push(event) {
			if (event.type === "toolcall_start") proposedTool = true;
			stream.push(event);
		},
	};

	// The returned event stream owns completion and error delivery.
	void (async () => {
		let output = createInitialAssistantMessage(model);
		const sink = noThrowCodexDiagnosticsSink(deps.getDiagnostics?.());
		const requestTiming = createCodexRequestTiming(
			sink,
			undefined,
			options?.sessionId,
		);
		const diagnostics: CodexDiagnosticsSink | undefined = sink
			? (event) =>
					sink({
						...event,
						requestId: requestTiming.requestId,
						sessionRequestOrdinal: requestTiming.sessionRequestOrdinal,
						requestCounterProcessId: requestTiming.requestCounterProcessId,
					})
			: undefined;
		let diagnosticsFailureRecorded = false;
		const recordFailure = (transport: "websocket" | "sse", error: unknown) => {
			if (!diagnostics) return;
			diagnosticsFailureRecorded = true;
			diagnostics({
				type: "failure",
				lane: request.lane,
				transport,
				failure: codexDiagnosticsFailure(error),
			});
		};
		async function checkToolInterruption(
			transport: "websocket" | "sse",
			error: unknown,
			recovery: CodexRecoveryBudget,
		) {
			if (!proposedTool) return;
			recordFailure(transport, error);
			if (error instanceof CodexProtocolError) throw error;
			// The host reads a size close as a dropped connection, so its own words stay out.
			const reason = isTooLarge(error)
				? "The message was too large."
				: buildProviderErrorMessage(error);
			if (!isTransientInterruption(error))
				throw new NonRetryableProviderError(
					`Codex stopped while writing a tool call. No tool was run. ${reason}`,
					{ cause: error },
				);
			const { rejection } = recovery.planRetry(error, 1);
			if (rejection) throw rejection;
			await recovery.waitForServerAdvice(error);
			// The host drops the failed answer, proposals included, before it asks again. It knows a
			// failure is worth retrying by its text: "overloaded", "connection lost".
			if (isCodexConnectionLimitError(error))
				throw new Error(
					"Connection lost at Codex’s 60-minute limit. This tool call didn’t run.",
					{ cause: error },
				);
			throw new Error(
				`${isCodexServerDirectedError(error) ? "Codex is overloaded and stopped" : "Connection lost"} while writing a tool call. No tool was run. ${reason}`,
				{ cause: error },
			);
		}
		try {
			const {
				accountId,
				canonicalSessionToken,
				reconstructedBody,
				body: initialBody,
				canonicalHistory,
				validatedPrefix,
				baseSseHeaders,
				websocketHeaders,
				websocketBody: initialWebsocketBody,
				transport,
			} = await request.prepare(diagnostics);
			const providerThinkingLevel = supportsCodexReasoningUpdates(model)
				? effectiveCodexEffort(initialBody)
				: undefined;
			if (providerThinkingLevel !== undefined)
				output.providerThinkingLevel = providerThinkingLevel;
			const newOutput = () =>
				createInitialAssistantMessage(model, providerThinkingLevel);
			const lane = request.lane;
			// A trigger identifies V2, not whether a turn depends on it. Unknown
			// phases stay on the bounded post-turn policy.
			const optionalCompaction =
				lane === "compaction" && !effectiveOptions.requiredCompaction;
			const configuredRetries = codexStreamMaxRetries(effectiveOptions);
			const streamMaxRetries = optionalCompaction
				? Math.min(2, configuredRetries)
				: configuredRetries;
			const callerSignal = effectiveOptions.signal;
			const recovery = new CodexRecoveryBudget(effectiveOptions);
			let body = initialBody;
			let websocketBody = initialWebsocketBody;
			const audio = (effectiveOptions.audioRecovery ??=
				AudioRecovery.forRequest(body));
			const retryAudio = async (error: unknown, via: "websocket" | "sse") => {
				const next = audio?.retry(codexAudioRejection(error), body);
				if (!next) return false;
				await request.beforeSend(next);
				if (callerSignal?.aborted) throw new Error("Request was aborted");
				body = next;
				websocketBody = { ...websocketBody, input: next.input };
				diagnostics?.({
					type: "retry",
					lane,
					transport: via,
					attempt: requestTiming.nextAttempt,
					delayMs: 0,
					failure: codexDiagnosticsFailure(error),
				});
				return true;
			};
			let streamStarted = false;
			if (transport !== "sse") {
				validateWebSocketTimeoutOptions(effectiveOptions);
				for (let attempt = 0; ;) {
					let websocketStarted = false;
					let websocketOutputEmitted = false;
					let requestBytes: number | undefined;
					const timing = requestTiming.start(lane, "websocket");
					try {
						await processWebSocketStream(
							resolveCodexWebSocketUrl(model.baseUrl),
							withCodexTurnState(websocketBody, deps.turnState),
							websocketHeaders,
							output,
							{
								push(event) {
									websocketOutputEmitted = true;
									progress.push(event);
								},
							},
							model,
							accountId,
							() => {
								websocketStarted = true;
								if (!streamStarted) {
									streamStarted = true;
									stream.push({ type: "start", partial: output });
								}
							},
							effectiveOptions,
							deps.turnState,
							diagnostics
								? {
										lane,
										attempt: timing.attempt,
										record: diagnostics,
										requestId: requestTiming.requestId,
										timing,
									}
								: undefined,
							{
								reconstructedRequestBody: reconstructedBody,
								token: canonicalSessionToken,
								decision: canonicalHistory,
								validatedPrefix,
							},
							(bytes) => {
								requestBytes = bytes;
							},
						);
						if (callerSignal?.aborted) throw new Error("Request was aborted");
						finalizeUsage(output);
						assertSuccessfulCodexOutput(output);
						timing.finish("completed");
						recordUsage(diagnostics, lane, "websocket", output);
						const recordSpend = deps.recordUsage?.(
							accountId,
							{ ...model, id: body.model },
							output.usage,
						);
						if (recordSpend)
							void Promise.resolve(recordSpend).catch(() => undefined);
						stream.push({
							type: "done",
							reason: output.stopReason,
							message: output,
						});
						return;
					} catch (error) {
						timing.finish(callerSignal?.aborted ? "aborted" : "failed");
						if (callerSignal?.aborted) throw error;
						await checkToolInterruption("websocket", error, recovery);
						if (audio && (await retryAudio(error, "websocket"))) continue;
						const messageTooBig = error instanceof WebSocketMessageTooBigError;
						if (
							websocketOutputEmitted &&
							(messageTooBig || isWebSocketSizeClose(error))
						) {
							recordFailure("websocket", error);
							throw new NonRetryableProviderError(
								"Codex stopped after output began because a WebSocket message was too large. The response was not replayed.",
							);
						}
						const upgradeRequired = isWebSocketUpgradeRequiredError(error);
						const unauthorized = isWebSocketUnauthorizedError(error);
						const retryableWebSocketError =
							!(error instanceof NonRetryableProviderError) &&
							(isCodexApiError(error) || !isPermanentWebSocketError(error)) &&
							isRetryableCodexStreamError(error);
						const connectionFailure =
							!isCodexApiError(error) && isWebSocketConnectionError(error);
						recovery.recordTransportFailure(
							retryableWebSocketError &&
								connectionFailure &&
								!upgradeRequired &&
								!messageTooBig &&
								!unauthorized
								? error
								: undefined,
						);
						const immediateFallback =
							!(error instanceof CodexProtocolError) &&
							(upgradeRequired || messageTooBig || unauthorized);
						const retryPlan = recovery.planRetry(error, attempt + 1);
						const fallbackArmed =
							immediateFallback ||
							(!retryPlan.rejection &&
								retryableWebSocketError &&
								attempt >= streamMaxRetries);
						appendAssistantMessageDiagnostic(
							output,
							createAssistantMessageDiagnostic(
								retryableWebSocketError
									? "provider_transport_failure"
									: "provider_stream_failure",
								error,
								{
									configuredTransport: preferredTransport,
									...(fallbackArmed ? { fallbackTransport: "sse" } : {}),
									eventsEmitted: websocketStarted,
									phase: websocketStarted
										? "after_message_stream_start"
										: "before_message_stream_start",
									...(requestBytes === undefined ? {} : { requestBytes }),
								},
							),
						);
						if (
							!immediateFallback &&
							retryableWebSocketError &&
							attempt < streamMaxRetries &&
							!retryPlan.rejection
						) {
							diagnostics?.({
								type: "retry",
								lane,
								transport: "websocket",
								attempt: requestTiming.nextAttempt,
								delayMs: retryPlan.delayMs,
								failure: codexDiagnosticsFailure(error),
							});
							await recovery.waitBeforeRetry(error, retryPlan);
							attempt++;
							output = newOutput();
							continue;
						}
						if (
							!immediateFallback &&
							retryPlan.rejection &&
							retryableWebSocketError
						) {
							recordFailure("websocket", retryPlan.rejection);
							throw retryPlan.rejection;
						}
						if (!fallbackArmed) {
							recordFailure("websocket", error);
							if (
								websocketStarted &&
								!(error instanceof CodexProtocolError) &&
								!isCodexApiError(error)
							) {
								throw new NonRetryableProviderError(
									"Codex stream ended after output began and cannot be continued from its incomplete response.",
								);
							}
							throw error;
						}
						const fallbackUntil =
							upgradeRequired || messageTooBig || unauthorized
								? undefined
								: Math.max(
										performance.now() + DEFAULT_WEBSOCKET_FALLBACK_COOLDOWN_MS,
										codexStreamRetryAfterDeadline(error) ?? 0,
									);
						// Changing transport must not bypass the server's retry deadline.
						if (!immediateFallback) {
							await recovery.waitForServerAdvice(error);
						}
						if (upgradeRequired || messageTooBig) {
							recordWebSocketSseFallback(effectiveOptions?.sessionId);
						} else if (
							fallbackUntil !== undefined &&
							performance.now() < fallbackUntil
						) {
							recordWebSocketSseFallback(effectiveOptions?.sessionId, {
								until: fallbackUntil,
							});
						}
						diagnostics?.({
							type: "fallback",
							lane,
							from: "websocket",
							to: "sse",
							reason: upgradeRequired
								? "upgrade_required"
								: messageTooBig
									? "message_too_big"
									: unauthorized
										? "unauthorized"
										: "retry_budget_exhausted",
						});
						output = newOutput();
						break;
					}
				}
			}

			// Successful WebSocket requests never need a full HTTP payload.
			const recordSseRetry = (error: unknown, delayMs: number | undefined) => {
				diagnostics?.({
					type: "retry",
					lane,
					transport: "sse",
					attempt: requestTiming.nextAttempt,
					delayMs,
					failure: codexDiagnosticsFailure(error),
				});
			};
			let connectionDelayMs = 5000;
			let sseBody = encodeCodexSSE(body, baseSseHeaders);
			const sseIdleTimeoutMs = normalizeTimeoutMs(
				effectiveOptions?.timeoutMs ?? DEFAULT_STREAM_IDLE_TIMEOUT_MS,
				"timeoutMs",
			);
			for (let attempt = 0; ;) {
				if (callerSignal?.aborted) throw new Error("Request was aborted");
				const responseItems: unknown[] = [];
				let timing: CodexAttemptTiming | undefined;
				try {
					if (effectiveOptions?.compactionDiagnostics) {
						Object.assign(effectiveOptions.compactionDiagnostics, {
							transport: "sse",
							continuation: undefined,
							continuationMismatch: undefined,
							previousResponseId: false,
							fullInputItems: body.input.length,
							sentInputItems: body.input.length,
						});
					}
					const response = await openCodexSSE(
						model,
						sseBody.data,
						sseBody.headers,
						effectiveOptions,
						deps.turnState,
						recovery,
						() => {
							timing = requestTiming.start(lane, "sse");
							diagnostics?.({
								type: "request",
								lane,
								transport: "sse",
								attempt: timing.attempt,
								requestMetadata: codexRequestDiagnostics(body, sseBody.headers),
								fullInputItems: body.input.length,
								sentInputItems: body.input.length,
								model: body.model,
								...(canonicalHistory ? { canonicalHistory } : {}),
								...(effectiveOptions?.compactionDiagnostics
									? {
											compaction: structuredClone(
												effectiveOptions.compactionDiagnostics,
											),
										}
									: {}),
							});
							return timing;
						},
						recordSseRetry,
					);
					if (!response.body) throw new Error("No response body");
					if (!streamStarted) {
						streamStarted = true;
						stream.push({ type: "start", partial: output });
					}
					await processCodexResponsesStream(
						parseSSE(response, effectiveOptions?.signal, sseIdleTimeoutMs),
						output,
						progress,
						model,
						{
							...effectiveOptions,
							onOutputItemDone: (item) => responseItems.push(item),
							onProviderStreamEvent: (event, eventModel) => {
								timing?.observe(event);
								return effectiveOptions?.onProviderStreamEvent?.(
									event,
									eventModel,
								);
							},
						},
					);
					finalizeUsage(output);
					if (callerSignal?.aborted) throw new Error("Request was aborted");
					assertSuccessfulCodexOutput(output);
					timing?.finish("completed");
					recordUsage(diagnostics, lane, "sse", output);
					const recordSpend = deps.recordUsage?.(
						accountId,
						{ ...model, id: body.model },
						output.usage,
					);
					if (recordSpend)
						void Promise.resolve(recordSpend).catch(() => undefined);
					for (const item of responseItems)
						effectiveOptions?.onOutputItemDone?.(item);
					if (!effectiveOptions?.canonicalCompaction)
						recordCanonicalSessionResponse({
							sessionId: effectiveOptions?.sessionId,
							url: resolveCodexWebSocketUrl(model.baseUrl),
							accountId,
							requestBody: body,
							reconstructedRequestBody: reconstructedBody,
							responseItems,
							token: canonicalSessionToken,
							validatedPrefix,
						});
					stream.push({
						type: "done",
						reason: output.stopReason,
						message: output,
					});
					return;
				} catch (error) {
					timing?.finish(callerSignal?.aborted ? "aborted" : "failed");
					if (callerSignal?.aborted) throw error;
					await checkToolInterruption("sse", error, recovery);
					// Only foreground, cancellable responses have an unbounded reconnect
					// policy. Optional work and unclassified compactions stay bounded.
					if (
						error instanceof CodexConnectionFailed &&
						!optionalCompaction &&
						callerSignal &&
						streamMaxRetries > 0
					) {
						recordSseRetry(error, connectionDelayMs);
						await sleep(connectionDelayMs, callerSignal);
						connectionDelayMs = Math.min(connectionDelayMs * 2, 60000);
						continue;
					}
					if (audio && (await retryAudio(error, "sse"))) {
						sseBody = encodeCodexSSE(body, baseSseHeaders);
						continue;
					}
					const retryable =
						!(error instanceof NonRetryableProviderError) &&
						isRetryableCodexStreamError(error);
					recovery.recordTransportFailure(
						retryable && !isCodexApiError(error) ? error : undefined,
					);
					const retryPlan = recovery.planRetry(error, attempt + 1);
					appendAssistantMessageDiagnostic(
						output,
						createAssistantMessageDiagnostic(
							retryable
								? "provider_transport_failure"
								: "provider_stream_failure",
							error,
							{
								configuredTransport: preferredTransport,
								eventsEmitted: output.content.length > 0,
								phase:
									output.content.length > 0
										? "after_message_stream_start"
										: "before_message_stream_start",
								requestBytes: sseBody.bytes,
							},
						),
					);
					if (retryable && attempt < streamMaxRetries && !retryPlan.rejection) {
						recordSseRetry(error, retryPlan.delayMs);
						await recovery.waitBeforeRetry(error, retryPlan);
						attempt++;
						output = newOutput();
						continue;
					}
					if (retryPlan.rejection && retryable) {
						recordFailure("sse", retryPlan.rejection);
						throw retryPlan.rejection;
					}
					recordFailure("sse", error);
					if (retryable)
						throw recovery.exhaustedError(
							"Codex stream retry budget was exhausted before a response completed.",
							error,
						);
					throw error;
				}
			}
		} catch (error) {
			if (!diagnosticsFailureRecorded)
				recordFailure(
					effectiveTransport === "sse" ? "sse" : "websocket",
					error,
				);
			output.content = output.content.filter(
				(block) => block.type !== "toolCall",
			);
			stream.push({
				type: "error",
				reason: (effectiveOptions?.signal?.aborted ? "aborted" : "error") as
					| "aborted"
					| "error",
				error: createErrorMessage(
					output,
					error,
					!!effectiveOptions?.signal?.aborted,
				),
			});
		} finally {
			await request.close();
			deps.onStreamSettled?.();
		}
	})();

	return stream;
}
