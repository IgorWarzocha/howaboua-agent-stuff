import {
	DEFAULT_MAX_RETRY_DELAY_MS,
	DEFAULT_STREAM_MAX_RETRIES,
	INITIAL_STREAM_RETRY_DELAY_MS,
	MAX_BACKOFF_RETRY_DELAY_MS,
	MAX_STREAM_MAX_RETRIES,
} from "../constants.ts";
import {
	buildProviderErrorMessage,
	NonRetryableProviderError,
} from "../errors.ts";
import {
	codexStreamRetryAfterDeadline,
	codexStreamRetryDelay,
	isCodexServerDirectedError,
} from "../stream-events.ts";
import { sleep } from "../sse.ts";
import type { OpenAICodexStreamOptions } from "../types.ts";

function codexStreamRetryDelayMs(retryCount: number): number {
	const base = INITIAL_STREAM_RETRY_DELAY_MS * 2 ** Math.max(0, retryCount - 1);
	return Math.min(
		MAX_BACKOFF_RETRY_DELAY_MS,
		base * (0.9 + Math.random() * 0.2),
	);
}

function formatRetryAtUtc(delayMs: number): string | undefined {
	const roundedMs = Math.ceil((Date.now() + delayMs) / 1000) * 1000;
	if (!Number.isFinite(roundedMs)) return undefined;
	const date = new Date(roundedMs);
	if (Number.isNaN(date.getTime())) return undefined;
	return `${date.toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

export function codexStreamMaxRetries(
	options: OpenAICodexStreamOptions | undefined,
): number {
	const configured = options?.maxRetries;
	if (configured === undefined) return DEFAULT_STREAM_MAX_RETRIES;
	if (!Number.isFinite(configured) || configured < 0) {
		throw new Error(`Invalid maxRetries: ${String(configured)}`);
	}
	return Math.min(Math.floor(configured), MAX_STREAM_MAX_RETRIES);
}

export class CodexRecoveryBudget {
	private lastTransportFailure: string | undefined;
	private readonly callerSignal: AbortSignal | undefined;
	private readonly maxRetryDelayMs: number;

	constructor(options: OpenAICodexStreamOptions) {
		this.callerSignal = options.signal;
		this.maxRetryDelayMs =
			options.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS;
	}

	// Pi classifies the final message text, not the exception class or diagnostic.
	recordTransportFailure = (error: unknown) => {
		this.lastTransportFailure =
			error === undefined ? undefined : buildProviderErrorMessage(error);
	};

	exhaustedError = (message: string, lastError?: unknown) => {
		const remainingAdviceMs = codexStreamRetryDelay(lastError);
		if (remainingAdviceMs !== undefined && remainingAdviceMs > 0) {
			const retryAt = formatRetryAtUtc(remainingAdviceMs);
			return new NonRetryableProviderError(
				retryAt
					? `Codex stream retry limit was reached before a response completed. Try again at ${retryAt}.`
					: "Codex stream retry limit was reached before a response completed.",
			);
		}
		if (isCodexServerDirectedError(lastError)) {
			return new NonRetryableProviderError(
				"Codex stream retry limit was reached before a response completed.",
			);
		}
		return new NonRetryableProviderError(
			this.lastTransportFailure
				? `${message} Last transport failure: ${this.lastTransportFailure}`
				: message,
		);
	};

	planRetry = (error: unknown, retryCount: number) => {
		const requestedDelayMs = codexStreamRetryDelay(error);
		const hasServerAdvice = codexStreamRetryAfterDeadline(error) !== undefined;
		const serverDirected = isCodexServerDirectedError(error);
		const plan = { serverDirected, hasServerAdvice };
		if (
			this.maxRetryDelayMs > 0 &&
			requestedDelayMs !== undefined &&
			requestedDelayMs > this.maxRetryDelayMs
		) {
			return {
				...plan,
				delayMs: undefined,
				rejection: new NonRetryableProviderError(
					`Codex server requested a wait of ${Math.ceil(requestedDelayMs)}ms, above the configured maximum of ${this.maxRetryDelayMs}ms (maxRetryDelayMs).`,
				),
			};
		}
		if (serverDirected && !hasServerAdvice) {
			return { ...plan, delayMs: undefined, rejection: undefined };
		}
		const delayMs = hasServerAdvice
			? (requestedDelayMs ?? 0)
			: codexStreamRetryDelayMs(retryCount);
		return { ...plan, delayMs, rejection: undefined };
	};

	waitBeforeRetry = async (
		error: unknown,
		plan: ReturnType<CodexRecoveryBudget["planRetry"]>,
	) => {
		if (plan.rejection) throw plan.rejection;
		// Hooks and diagnostics may take time. Expired advice means zero,
		// not another full delay or a fresh local backoff.
		const delayMs = codexStreamRetryDelay(error) ?? plan.delayMs ?? 0;
		if (delayMs > 0) {
			await sleep(Math.ceil(delayMs), this.callerSignal);
		}
		if (this.callerSignal?.aborted) throw new Error("Request was aborted");
	};

	waitForServerAdvice = async (error: unknown) => {
		const delayMs = codexStreamRetryDelay(error);
		if (delayMs !== undefined && delayMs > 0) {
			await sleep(Math.ceil(delayMs), this.callerSignal);
		}
		if (this.callerSignal?.aborted) throw new Error("Request was aborted");
	};
}
