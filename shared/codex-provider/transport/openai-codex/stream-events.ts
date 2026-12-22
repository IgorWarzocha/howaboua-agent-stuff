import { processResponsesStream } from "../openai-responses/shared.ts";
import type {
	Api,
	AssistantMessage,
	AssistantMessageEventStream,
	Model,
} from "@earendil-works/pi-ai";
import { CODEX_RESPONSE_STATUSES } from "./constants.ts";
import {
	audioRejection,
	type AudioRejection,
	codexErrorMessage,
	codexRetryAfterDeadline,
	isRetryableStreamStatus,
	isTerminalRateLimitError,
} from "./errors.ts";
import { applyServiceTierPricing, resolveCodexServiceTier } from "./usage.ts";
import type {
	OpenAICodexStreamOptions,
	ServiceTier,
	StreamEventShape,
} from "./types.ts";

export type CodexRetryPolicy = "never" | "server_directed" | "backoff";

const WEBSOCKET_CONNECTION_LIMIT_REACHED_CODE =
	"websocket_connection_limit_reached";
const PREVIOUS_RESPONSE_NOT_FOUND_CODE = "previous_response_not_found";
const SERVER_DIRECTED_CODEX_ERROR_CODES = new Set([
	"server_is_overloaded",
	"policy_capacity_unavailable",
]);
const RATE_LIMIT_MESSAGE_RETRY_CODES = new Set([
	"rate_limit_exceeded",
	"slow_down",
]);
const BACKOFF_CODEX_ERROR_CODES = new Set([
	WEBSOCKET_CONNECTION_LIMIT_REACHED_CODE,
	PREVIOUS_RESPONSE_NOT_FOUND_CODE,
	"rate_limit_exceeded",
	"slow_down",
]);
const FATAL_CODEX_ERROR_CODES = new Set([
	"api_key_spend_limit_exceeded",
	"bio_policy",
	"budget_reached",
	"context_length_exceeded",
	"credit_balance_exhausted",
	"cyber_policy",
	"flex_unavailable",
	"insufficient_quota",
	"invalid_prompt",
	"invalid_request",
	"invalid_request_error",
	"misalignment_policy_violation",
	"organization_spend_limit_exceeded",
	"organization_usage_limit_exceeded",
	"project_spend_limit_exceeded",
	"spend_limit_reached",
	"usage_not_included",
	"usage_limit_reached",
]);

class CodexApiError extends Error {
	readonly audio?: AudioRejection | undefined;
	readonly code?: string | undefined;
	readonly payload?: StreamEventShape | undefined;
	readonly retryPolicy: CodexRetryPolicy;
	readonly retryable: boolean;
	readonly retryAfter?: number | undefined;
	readonly status?: number | undefined;

	constructor(
		message: string,
		options?: {
			audio?: AudioRejection | undefined;
			code?: string | undefined;
			payload?: StreamEventShape | undefined;
			retryPolicy?: CodexRetryPolicy | undefined;
			retryDelayMs?: number | undefined;
			retryAfter?: number | undefined;
			status?: number | undefined;
		},
	) {
		super(message);
		this.name = "CodexApiError";
		this.audio = options?.audio;
		this.code = options?.code;
		this.payload = options?.payload;
		this.retryPolicy = options?.retryPolicy ?? "never";
		this.retryAfter =
			options?.retryAfter ??
			(options?.retryDelayMs !== undefined
				? performance.now() + options.retryDelayMs
				: undefined);
		this.retryable =
			this.retryPolicy === "backoff" ||
			(this.retryPolicy === "server_directed" && this.retryAfter !== undefined);
		this.status = options?.status;
	}
}

class CodexRetryableStreamError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "CodexRetryableStreamError";
	}
}

export class CodexProtocolError extends Error {
	constructor(message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "CodexProtocolError";
	}
}

export function isRetryableCodexStreamError(error: unknown): boolean {
	if (error instanceof CodexApiError) return error.retryable;
	return !(error instanceof CodexProtocolError);
}

export function isCodexApiError(error: unknown): boolean {
	return error instanceof CodexApiError;
}

export function codexAudioRejection(
	error: unknown,
): AudioRejection | undefined {
	return error instanceof CodexApiError ? error.audio : undefined;
}

export function isCodexServerDirectedError(error: unknown): boolean {
	return (
		error instanceof CodexApiError && error.retryPolicy === "server_directed"
	);
}

export function codexStreamRetryAfterDeadline(
	error: unknown,
): number | undefined {
	return error instanceof CodexApiError ? error.retryAfter : undefined;
}

export function codexStreamRetryDelay(error: unknown): number | undefined {
	return error instanceof CodexApiError && error.retryAfter !== undefined
		? Math.max(0, error.retryAfter - performance.now())
		: undefined;
}

function httpRetryPolicy(
	code: string | undefined,
	message: string,
	status: number,
): CodexRetryPolicy {
	if (isTerminalCodexRejection(code, status)) return "never";
	if (code && FATAL_CODEX_ERROR_CODES.has(code)) return "never";
	if (status === 429) {
		return isTerminalRateLimitError(`${code ?? ""} ${message}`)
			? "never"
			: "server_directed";
	}
	if (code && SERVER_DIRECTED_CODEX_ERROR_CODES.has(code)) {
		return "server_directed";
	}
	if (code === "slow_down" && status === 503) return "backoff";
	return isRetryableStreamStatus(status) ? "backoff" : "never";
}

export function createCodexHttpError(
	message: string,
	code: string | undefined,
	status: number,
	retryAfter?: number,
	audio?: AudioRejection,
): Error {
	const retryPolicy = httpRetryPolicy(code, message, status);
	return new CodexApiError(message, {
		audio,
		...(code ? { code } : {}),
		status,
		retryAfter: retryPolicy === "never" ? undefined : retryAfter,
		retryPolicy,
	});
}

export function assertSuccessfulCodexOutput(
	output: AssistantMessage,
): asserts output is AssistantMessage & {
	stopReason: "stop" | "length" | "toolUse";
} {
	if (output.stopReason === "pending") {
		throw new CodexRetryableStreamError(
			"Responses stream ended with a pending result",
		);
	}
	if (output.stopReason === "aborted" || output.stopReason === "error") {
		throw new CodexProtocolError(
			output.errorMessage ||
				"Responses stream ended without a successful result",
		);
	}
}

export function assertSuccessfulCodexStatus(
	status: string | undefined,
): asserts status is "completed" {
	if (status === "completed") return;
	if (!status || status === "queued" || status === "in_progress") {
		throw new CodexRetryableStreamError(
			"Responses stream ended with a pending result",
		);
	}
	if (status === "failed" || status === "cancelled") {
		throw new CodexProtocolError(
			"Responses stream ended without a successful result",
		);
	}
	throw new CodexProtocolError(`Unhandled Codex response status: ${status}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

function recordStatus(
	record: Record<string, unknown> | undefined,
): number | undefined {
	const status =
		record?.["status"] ?? record?.["status_code"] ?? record?.["statusCode"];
	const parsed =
		typeof status === "string" && /^\d+$/.test(status)
			? Number(status)
			: status;
	return typeof parsed === "number" && Number.isInteger(parsed)
		? parsed
		: undefined;
}

function eventStatus(event: StreamEventShape): number | undefined {
	const eventError = isRecord(event["error"]) ? event["error"] : undefined;
	const response = isRecord(event.response) ? event.response : undefined;
	const responseError = isRecord(response?.["error"])
		? response["error"]
		: undefined;
	return (
		recordStatus(event) ??
		recordStatus(eventError) ??
		recordStatus(responseError) ??
		recordStatus(response)
	);
}

function isTerminalCodexRejection(
	code: string | undefined,
	status: number | undefined,
): boolean {
	// Recognised rejections are terminal only at their documented status. A 503
	// carrying the same code is still a transient provider failure.
	if (status === undefined) {
		return (
			code === "content_policy_violation" ||
			code === "inference_hook_denied" ||
			code === "invalid_access_program" ||
			code === "unsupported_access_program" ||
			code === "access_program_not_enabled" ||
			code === "model_not_found"
		);
	}
	if (status === 400) {
		return (
			code === "content_policy_violation" ||
			code === "model_not_found" ||
			code === "budget_reached"
		);
	}
	if (status === 403) {
		return (
			code === "inference_hook_denied" ||
			code === "access_program_not_enabled" ||
			code === "invalid_workspace_selected" ||
			code === "codex_workspace_access_denied" ||
			code === "model_not_found"
		);
	}
	return status === 404 && code === "model_not_found";
}

function streamRetryPolicy(
	code: string | undefined,
	message: string | undefined,
	status: number | undefined,
	defaultRetryable: boolean,
): CodexRetryPolicy {
	if (isTerminalCodexRejection(code, status)) return "never";
	if (
		(code === "rate_limit_exceeded" || status === 429) &&
		isTerminalRateLimitError(`${code ?? ""} ${message ?? ""}`)
	) {
		return "never";
	}
	if (code && FATAL_CODEX_ERROR_CODES.has(code)) return "never";
	if (code && SERVER_DIRECTED_CODEX_ERROR_CODES.has(code)) {
		return "server_directed";
	}
	if (status === 429) return "server_directed";
	if (code && BACKOFF_CODEX_ERROR_CODES.has(code)) return "backoff";
	if (status !== undefined) {
		return isRetryableStreamStatus(status) ? "backoff" : "never";
	}
	return defaultRetryable ? "backoff" : "never";
}

function codexApiRetryDelayMs(
	code: string | undefined,
	message: string | undefined,
): number | undefined {
	if (!code || !RATE_LIMIT_MESSAGE_RETRY_CODES.has(code) || !message) {
		return undefined;
	}
	const match = /try again in\s*(\d+(?:\.\d+)?)\s*(s|ms|seconds?)/i.exec(
		message,
	);
	if (!match?.[1] || !match[2]) return undefined;
	const value = Number(match[1]);
	if (!Number.isFinite(value) || value < 0) return undefined;
	const delayMs = match[2].toLowerCase() === "ms" ? value : value * 1000;
	return Number.isFinite(delayMs) ? delayMs : undefined;
}

function streamRetryAfterDeadline(headers: unknown): number | undefined {
	if (!isRecord(headers)) return undefined;
	let deadline: number | undefined;
	for (const [name, value] of Object.entries(headers)) {
		if (typeof value !== "string" && typeof value !== "number") continue;
		const key = name.toLowerCase();
		if (key === "retry-after-ms") {
			const milliseconds = codexRetryAfterDeadline(undefined, String(value));
			if (milliseconds !== undefined) return milliseconds;
		} else if (key === "retry-after") {
			deadline ??= codexRetryAfterDeadline(String(value));
		}
	}
	return deadline;
}

function streamFailureOptions(
	event: StreamEventShape,
	error: Record<string, unknown> | undefined,
	code: string | undefined,
	message: string | undefined,
) {
	const status = eventStatus(event);
	const audio = audioRejection(status, error ?? event);
	const retryPolicy = audio
		? "never"
		: streamRetryPolicy(code, message, status, true);
	const retryAfter =
		retryPolicy !== "never"
			? (streamRetryAfterDeadline(error?.["headers"]) ??
				streamRetryAfterDeadline(event["headers"]))
			: undefined;
	return {
		audio,
		code,
		payload: event,
		retryPolicy,
		status,
		retryAfter,
		retryDelayMs:
			retryPolicy === "backoff" && retryAfter === undefined
				? codexApiRetryDelayMs(code, message)
				: undefined,
	};
}

function extractCodexEventError(
	event: StreamEventShape,
	nested: Record<string, unknown> | undefined,
): {
	code?: string | undefined;
	message?: string | undefined;
} {
	return {
		code:
			typeof event.code === "string"
				? event.code
				: typeof nested?.["code"] === "string"
					? nested["code"]
					: typeof nested?.["type"] === "string"
						? nested["type"]
						: undefined,
		message:
			typeof event.message === "string"
				? event.message
				: typeof nested?.["message"] === "string"
					? nested["message"]
					: undefined,
	};
}

// Interrupt the pending transport read, not the caller's signal. Otherwise a
// stalled model looks like a user cancellation or a retryable disconnect.
export async function* guardToolArgumentProgress(
	read: (signal: AbortSignal) => AsyncIterable<StreamEventShape>,
	caller: AbortSignal | undefined,
	idleTimeoutMs: number | undefined,
): AsyncIterable<StreamEventShape> {
	const limit = Math.min(30_000, idleTimeoutMs || Infinity);
	const stalled = new AbortController();
	const signal = caller
		? AbortSignal.any([caller, stalled.signal])
		: stalled.signal;
	const pending = new Set<number>();
	function progressed(event: StreamEventShape): boolean {
		const index = event["output_index"];
		const tool =
			event.item?.type === "function_call" ||
			event.item?.type === "custom_tool_call";
		// Some endpoints send the complete item without a preceding added event.
		if (event.type === "response.output_item.done" && tool) {
			if (typeof index === "number") pending.delete(index);
			return true;
		}
		if (typeof index !== "number") return false;
		switch (event.type) {
			case "response.output_item.added":
				if (!tool) return false;
				pending.add(index);
				return true;
			case "response.function_call_arguments.delta":
			case "response.custom_tool_call_input.delta":
				return (
					pending.has(index) &&
					typeof event["delta"] === "string" &&
					event["delta"].length > 0
				);
			default:
				return false;
		}
	}

	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		for await (const event of read(signal)) {
			if (progressed(event)) {
				clearTimeout(timer);
				// item.done finalises the arguments, not the generation. Durable
				// still cannot execute the proposal until response.completed.
				timer = setTimeout(() => stalled.abort(), limit);
			} else if (
				!pending.size &&
				event.type === "response.output_item.added" &&
				(event.item?.type === "reasoning" || event.item?.type === "message")
			) {
				clearTimeout(timer);
			}
			yield event;
		}
	} catch (error) {
		if (stalled.signal.aborted && !caller?.aborted)
			throw new CodexProtocolError(
				(pending.size
					? "The model stopped sending tool arguments for "
					: "The model did not finish its tool response for ") +
					limit / 1000 +
					" seconds. The incomplete call was not run or replayed.",
			);
		throw error;
	} finally {
		clearTimeout(timer);
	}
}

export async function* mapCodexEvents(
	events: AsyncIterable<StreamEventShape>,
	output?: AssistantMessage,
	onProviderStreamEvent?: (event: StreamEventShape) => void | Promise<void>,
): AsyncIterable<StreamEventShape> {
	let sawTerminalResponse = false;
	for await (const event of events) {
		try {
			await onProviderStreamEvent?.(event);
		} catch (error) {
			throw new CodexProtocolError(
				`Provider stream observer failed: ${error instanceof Error ? error.message : String(error)}`,
				{ cause: error },
			);
		}
		const type = typeof event.type === "string" ? event.type : undefined;
		if (!type) continue;

		if (type === "error") {
			const error = isRecord(event["error"]) ? event["error"] : undefined;
			const { code, message } = extractCodexEventError(event, error);
			throw new CodexApiError(
				`Codex error: ${codexErrorMessage(code, message) || code || JSON.stringify(event)}`,
				streamFailureOptions(event, error, code, message),
			);
		}

		if (type === "response.failed") {
			const error = isRecord(event.response?.error)
				? event.response.error
				: undefined;
			const code =
				typeof error?.["code"] === "string"
					? error["code"]
					: typeof error?.["type"] === "string"
						? error["type"]
						: undefined;
			const message =
				typeof error?.["message"] === "string" ? error["message"] : undefined;
			throw new CodexApiError(
				codexErrorMessage(code, message) || "Codex response failed",
				streamFailureOptions(event, error, code, message),
			);
		}

		if (
			type === "response.done" ||
			type === "response.completed" ||
			type === "response.incomplete"
		) {
			sawTerminalResponse = true;
			const response = event.response;
			if (output && typeof response?.["end_turn"] === "boolean")
				output.endTurn = response["end_turn"];
			yield {
				...event,
				type: "response.completed",
				response: response
					? { ...response, status: normalizeCodexStatus(response.status) }
					: response,
			};
			return;
		}

		yield event;
	}

	if (!sawTerminalResponse) {
		throw new Error("Stream closed before response.completed");
	}
}

function normalizeCodexStatus(status: string | undefined): string | undefined {
	if (typeof status !== "string") return undefined;
	return CODEX_RESPONSE_STATUSES.has(status) ? status : undefined;
}

function responseStreamOptions<TApi extends Api>(
	options: OpenAICodexStreamOptions | undefined,
	model: Model<TApi>,
) {
	return {
		serviceTier: (
			options as { serviceTier?: ServiceTier | undefined } | undefined
		)?.serviceTier,
		...(options?.grammarToolInputProperties
			? { grammarToolInputProperties: options.grammarToolInputProperties }
			: {}),
		...(options?.onOutputItemDone
			? { onOutputItemDone: options.onOutputItemDone }
			: {}),
		resolveServiceTier: resolveCodexServiceTier,
		applyServiceTierPricing: (usage, serviceTier) =>
			applyServiceTierPricing(usage, serviceTier, model as Model<Api>),
	} satisfies Parameters<typeof processResponsesStream>[4];
}

export async function processMappedCodexResponsesStream<TApi extends Api>(
	events: AsyncIterable<StreamEventShape>,
	output: AssistantMessage,
	stream: Pick<AssistantMessageEventStream, "push">,
	model: Model<TApi>,
	options: OpenAICodexStreamOptions | undefined,
): Promise<void> {
	await processResponsesStream(
		(options?.audioRecovery?.waitForOutput(events) ??
			events) as AsyncIterable<never>,
		output,
		stream,
		model,
		responseStreamOptions(options, model),
	);
}

export async function processCodexResponsesStream<TApi extends Api>(
	events: AsyncIterable<StreamEventShape>,
	output: AssistantMessage,
	stream: Pick<AssistantMessageEventStream, "push">,
	model: Model<TApi>,
	options: OpenAICodexStreamOptions | undefined,
): Promise<void> {
	await processMappedCodexResponsesStream(
		mapCodexEvents(events, output, (event) =>
			options?.onProviderStreamEvent?.(event, model),
		),
		output,
		stream,
		model,
		options,
	);
}
