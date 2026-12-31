// Adapted from Pi's Google Generative AI stream. See NOTICE.
import {
	type AssistantMessage,
	type AssistantMessageEventStream,
	type Api,
	clampThinkingLevel,
	createAssistantMessageEventStream,
	type FetchFunction,
	type Model,
	type SimpleStreamOptions,
	type StreamOptions,
	type TranscriptContext,
} from "@earendil-works/pi-ai";
import { buildBaseOptions } from "@earendil-works/pi-ai/api/simple-options";
import { classifyGoogleInteractionsError } from "@earendil-works/pi-ai/api/google-interactions-errors";
import {
	formatProviderError,
	normalizeProviderError,
} from "@earendil-works/pi-ai/utils/error-body";
import {
	headersToRecord,
	providerHeadersToRecord,
} from "@earendil-works/pi-ai/utils/headers";
import { getIdentityHeaders } from "@earendil-works/pi-ai/utils/identity";
import { retryProviderRequest } from "@earendil-works/pi-ai/utils/provider-retry";
import {
	collectGroundingLinks,
	type PublishGroundingLinks,
} from "./grounding.ts";
import {
	heliumModelId,
	interactionsApi,
	interactionsEndpointUrl,
	isGoogleAiUltraModel,
} from "./model.ts";
import {
	adviceFromBody,
	adviceFromHeaders,
	nonUltraSkipsRetryWait,
	resolveRetryable429,
	type RetryDecision,
	waitForRetryAdvice,
} from "./retry-after.ts";
import { consumeInteraction, record } from "./stream-events.ts";
import { convertTranscript, type ResolveRecording } from "./transcript.ts";
import { imageBlockedText, type ResolveMedia } from "./media.ts";

type InteractionModel = Model<Api>;
type GoogleOptions = StreamOptions & {
	toolChoice?: unknown;
	thinkingLevel?: string;
	includeThoughts?: boolean;
	deferred?: unknown;
};

export function createInteractionsApi(
	lifetime: AbortSignal,
	{
		fetch,
		getBlockImages,
		publishGroundingLinks,
		resolveMedia,
		resolveRecording,
	}: {
		fetch?: FetchFunction;
		getBlockImages: () => boolean;
		publishGroundingLinks?: PublishGroundingLinks;
		resolveMedia?: ResolveMedia;
		resolveRecording?: ResolveRecording;
	},
) {
	function stream(
		model: InteractionModel,
		context: TranscriptContext,
		options: GoogleOptions = {},
	) {
		const stream = createAssistantMessageEventStream();
		void run(model, context, options, stream);
		return stream;
	}

	async function run(
		model: InteractionModel,
		context: TranscriptContext,
		options: GoogleOptions,
		stream: AssistantMessageEventStream,
	) {
		const output: AssistantMessage = {
			role: "assistant",
			content: [],
			api: interactionsApi,
			provider: model.provider,
			model: model.id,
			...(options.thinkingLevel !== undefined && {
				providerThinkingLevel: options.thinkingLevel,
			}),
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: "pending",
			timestamp: Date.now(),
		};

		const signals = [lifetime];
		if (options.signal) signals.push(options.signal);
		const signal = AbortSignal.any(signals);
		let response: Response | undefined;
		let detachActiveAttempt: (() => void) | undefined;
		try {
			signal.throwIfAborted();
			const ultra = isGoogleAiUltraModel(model);
			const headers = new Headers(
				providerHeadersToRecord(
					getIdentityHeaders(model, options.identity),
					model.headers,
					options.headers,
				),
			);
			if (ultra) {
				if (!headers.has("authorization"))
					throw new Error(`No credentials for provider: ${model.provider}`);
			} else {
				if (!options.apiKey)
					throw new Error(`No API key for provider: ${model.provider}`);
				headers.set("x-goog-api-key", options.apiKey);
			}
			if (options.deferred)
				throw new Error(
					"Gemini Interactions does not support deferred generation",
				);
			const request = buildParams(
				model,
				context,
				options,
				resolveMedia,
				resolveRecording,
			);
			const payload = await options.onPayload?.(request, model);
			const body = record(payload === undefined ? request : payload);
			if (
				body["store"] !== false ||
				body["stream"] !== true ||
				body["background"] ||
				body["previous_interaction_id"] !== undefined ||
				body["model"] !== model.id
			)
				throw new Error(
					"Gemini Interactions payload must keep the selected model and stateless streaming",
				);
			headers.set("content-type", "application/json");
			headers.set("accept", "text/event-stream");
			const endpointUrl = interactionsEndpointUrl(model);
			let serialized: { blockImages: boolean; body: string } | undefined;
			const send = fetch ?? options.fetch ?? globalThis.fetch;
			response = await retryProviderRequest(
				async () => {
					let spentMs = 0;
					let adviceAttempts = 0;
					for (;;) {
						signal.throwIfAborted();
						// The settings UI can run during a payload hook or retry delay.
						const blockImages = getBlockImages();
						if (serialized?.blockImages !== blockImages)
							serialized = {
								blockImages,
								body: JSON.stringify(
									blockImages ? redactInputImages(body) : body,
								),
							};
						if (!serialized)
							throw new Error("Gemini Interactions request was not serialized");
						const { result, detach } = await postInteraction(serialized.body);
						if (result.ok) {
							detachActiveAttempt = detach;
							return result;
						}
						let failure: RetryDecision;
						try {
							failure = await readAttemptFailure(result, {
								ultra,
								modelId: model.id,
								maxRetryDelayMs: options.maxRetryDelayMs,
								spentMs,
								adviceAttempts,
							});
						} finally {
							detach();
						}
						if (failure.action === "wait") {
							await reportResponse(result);
							await waitForRetryAdvice(failure.advice.deadlineMs, signal);
							spentMs += failure.advice.delayMs;
							adviceAttempts += 1;
							continue;
						}
						if (!failure.withStatus) {
							await reportResponse(result);
							throw new Error(failure.message);
						}
						throw Object.assign(new Error(failure.message), {
							status: result.status,
							headers: result.headers,
						});
					}

					function reportResponse(result: Response) {
						return options.onResponse?.(
							{
								status: result.status,
								headers: headersToRecord(result.headers),
							},
							model,
						);
					}

					async function postInteraction(requestBody: string) {
						// Apply timeoutMs only while waiting for response headers; long
						// streams must not hit a fixed wall-clock deadline.
						const attempt = new AbortController();
						const forwardAbort = () => attempt.abort(signal.reason);
						if (signal.aborted) forwardAbort();
						else signal.addEventListener("abort", forwardAbort, { once: true });
						const detach = () =>
							signal.removeEventListener("abort", forwardAbort);
						let timedOut = false;
						const timer =
							options.timeoutMs === undefined
								? undefined
								: setTimeout(() => {
										timedOut = true;
										attempt.abort(
											new Error("Gemini Interactions request timed out"),
										);
									}, options.timeoutMs);
						try {
							const result = await send(endpointUrl, {
								method: "POST",
								headers,
								body: requestBody,
								signal: attempt.signal,
								redirect: "error",
							});
							return { result, detach };
						} catch (error) {
							detach();
							if (timedOut && !signal.aborted)
								throw new Error("Gemini Interactions request timed out");
							throw error;
						} finally {
							if (timer !== undefined) clearTimeout(timer);
						}
					}
				},
				{
					...(options.maxRetries === undefined
						? {}
						: { maxRetries: options.maxRetries }),
					...(options.maxRetryDelayMs === undefined
						? {}
						: { maxRetryDelayMs: options.maxRetryDelayMs }),
					signal,
					onErrorResponse: (response) => options.onResponse?.(response, model),
				},
			);
			await options.onResponse?.(
				{ status: response.status, headers: headersToRecord(response.headers) },
				model,
			);
			if (
				!response.body ||
				!response.headers.get("content-type")?.includes("text/event-stream")
			)
				throw new Error("Gemini Interactions did not return an event stream");
			stream.push({ type: "start", partial: output });
			const grounding = collectGroundingLinks();
			const reason = await consumeInteraction(
				response.body,
				stream,
				output,
				model,
				options,
				signal,
				grounding,
			);
			signal.throwIfAborted();
			publishGroundingLinks?.(grounding.links);
			output.stopReason = reason;
			stream.push({ type: "done", reason, message: output });
		} catch (error) {
			output.stopReason =
				lifetime.aborted || options.signal?.aborted ? "aborted" : "error";
			output.errorMessage = formatProviderError(normalizeProviderError(error));
			stream.push({ type: "error", reason: output.stopReason, error: output });
		} finally {
			detachActiveAttempt?.();
			stream.end();
			// Also covers rejection by onResponse before anyone reads the body.
			if (response?.body && !response.body.locked)
				await response.body.cancel().catch(() => {});
		}
	}

	const streamSimple = (
		model: InteractionModel,
		context: TranscriptContext,
		options?: SimpleStreamOptions,
	) => {
		const resolved = clampThinkingLevel(model, options?.reasoning ?? "off");
		const thinkingLevel = model.thinkingLevelMap?.[resolved] ?? resolved;
		return stream(model, context, {
			...buildBaseOptions(model, context, options),
			...(options?.toolChoice && { toolChoice: options.toolChoice }),
			...(thinkingLevel !== "off" && { thinkingLevel }),
			includeThoughts: Boolean(options?.reasoning) || thinkingLevel !== "off",
			deferred: options?.deferred,
		});
	};
	return { stream, streamSimple };
}

function redactInputImages(body: Record<string, unknown>) {
	const input = body["input"];
	if (!Array.isArray(input)) return body;
	return {
		...body,
		input: input.map((step: unknown) => {
			if (!step || typeof step !== "object" || !("type" in step)) return step;
			if (
				step.type === "user_input" &&
				"content" in step &&
				Array.isArray(step.content)
			)
				return { ...step, content: redactImageBlocks(step.content) };
			if (
				step.type === "function_result" &&
				"result" in step &&
				Array.isArray(step.result)
			)
				return { ...step, result: redactImageBlocks(step.result) };
			return step;
		}),
	};
}

function redactImageBlocks(blocks: readonly unknown[]) {
	return blocks.map((block) =>
		block &&
		typeof block === "object" &&
		"type" in block &&
		block.type === "image"
			? { type: "text", text: imageBlockedText }
			: block,
	);
}

function buildParams(
	model: InteractionModel,
	context: TranscriptContext,
	options: GoogleOptions,
	resolveMedia: ResolveMedia | undefined,
	resolveRecording: ResolveRecording | undefined,
) {
	const toolChoice = options.toolChoice;
	if (
		toolChoice !== undefined &&
		toolChoice !== "auto" &&
		toolChoice !== "none" &&
		toolChoice !== "any"
	)
		throw new Error(
			"Gemini Interactions supports auto, none and any tool choice",
		);
	const transcript = convertTranscript(
		model,
		context,
		resolveMedia,
		resolveRecording,
	);
	// Temporarily unwired: offering { type: "google_search" } makes Google's server
	// inject dynamic time/location <context> before the latest user turn (with no API
	// option to keep it static), invalidating Gemini 4 implicit prompt caching on every
	// user turn. Keep grounding helpers wired so this can be revisited cleanly later.
	return {
		model: model.id,
		...transcript,
		// ...(!isGoogleAiUltraModel(model) &&
		// 	(toolChoice === undefined || toolChoice === "auto") && {
		// 		tools: [...(transcript.tools ?? []), { type: "google_search" }],
		// 	}),
		stream: true,
		store: false,
		generation_config: {
			temperature: model.id === heliumModelId ? undefined : options.temperature,
			max_output_tokens: options.maxTokens,
			thinking_level: options.thinkingLevel,
			thinking_summaries: options.includeThoughts ? "auto" : undefined,
			tool_choice: toolChoice,
		},
	};
}

async function readAttemptFailure(
	response: Response,
	input: {
		ultra: boolean;
		modelId: string;
		maxRetryDelayMs: number | undefined;
		spentMs: number;
		adviceAttempts: number;
	},
): Promise<RetryDecision> {
	if (response.status === 429) {
		const headerAdvice = adviceFromHeaders(response.headers);
		const rawBody = await readErrorBody(response);
		const advice = headerAdvice ?? adviceFromBody(rawBody);
		if (input.ultra) {
			const classified = classifyGoogleInteractionsError({
				status: response.status,
				headers: response.headers,
				body: rawBody,
				modelId: input.modelId,
			});
			if (classified.final)
				return {
					action: "throw",
					message: classified.message,
					withStatus: false,
				};
			return resolveRetryable429({
				advice,
				maxRetryDelayMs: input.maxRetryDelayMs,
				spentMs: input.spentMs,
				adviceAttempts: input.adviceAttempts,
				providerMessage: classified.message,
				skipWait: false,
			});
		}
		return resolveRetryable429({
			advice,
			maxRetryDelayMs: input.maxRetryDelayMs,
			spentMs: input.spentMs,
			adviceAttempts: input.adviceAttempts,
			providerMessage: httpMessage(response.status, rawBody),
			skipWait: nonUltraSkipsRetryWait(rawBody),
		});
	}
	const rawBody = await readErrorBody(response);
	if (input.ultra) {
		const classified = classifyGoogleInteractionsError({
			status: response.status,
			headers: response.headers,
			body: rawBody,
			modelId: input.modelId,
		});
		return { action: "throw", message: classified.message, withStatus: true };
	}
	return {
		action: "throw",
		message: httpMessage(response.status, rawBody),
		withStatus: true,
	};
}

function httpMessage(status: number, rawBody: string) {
	return rawBody
		? "Gemini Interactions HTTP " + status + ": " + rawBody
		: "Gemini Interactions HTTP " + status;
}

async function readErrorBody(response: Response) {
	const reader = response.body?.getReader();
	if (!reader) return "";
	const decoder = new TextDecoder();
	let text = "";
	try {
		while (text.length < 4000) {
			const part = await reader.read();
			if (part.done) break;
			text += decoder.decode(part.value, { stream: true });
		}
	} finally {
		await reader.cancel().catch(() => {});
		reader.releaseLock();
	}
	return (text + decoder.decode()).slice(0, 4000);
}
