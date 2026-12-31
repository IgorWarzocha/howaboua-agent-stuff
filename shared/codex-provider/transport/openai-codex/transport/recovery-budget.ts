import {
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

function formatWait(ms: number): string {
	const minutes = Math.floor(ms / 60_000);
	const seconds = (ms % 60_000) / 1000;
	if (!minutes) return `${seconds}s`;
	return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`;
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
		// Codex follows the server deadline unless the host supplies a limit.
		// Pi also passes its default here; we cannot distinguish it from a user choice.
		this.maxRetryDelayMs = options.maxRetryDelayMs ?? 0;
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
			const wait = formatWait(Math.ceil(requestedDelayMs / 1000) * 1000);
			const retryAt = formatRetryAtUtc(requestedDelayMs);
			return {
				...plan,
				delayMs: undefined,
				rejection: new NonRetryableProviderError(
					`Codex asked us to wait ${wait}. The automatic retry limit is ${formatWait(this.maxRetryDelayMs)}.${retryAt ? ` Try again at ${retryAt}.` : ""}`,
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
		if (plan.hasServerAdvice) return this.waitForServerAdvice(error);
		if (plan.delayMs) await sleep(Math.ceil(plan.delayMs), this.callerSignal);
		if (this.callerSignal?.aborted) throw new Error("Request was aborted");
	};

	waitForServerAdvice = async (error: unknown) => {
		// Recheck the monotonic deadline after hooks and every wake. Longer
		// timers overflow to a near-immediate wake in Node.
		let remaining = codexStreamRetryDelay(error);
		while (remaining !== undefined && remaining > 0) {
			await sleep(
				Math.min(Math.ceil(remaining), 2_147_483_647),
				this.callerSignal,
			);
			remaining = codexStreamRetryDelay(error);
		}
		if (this.callerSignal?.aborted) throw new Error("Request was aborted");
	};
}
