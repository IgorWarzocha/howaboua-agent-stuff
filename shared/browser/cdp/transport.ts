import { sleep } from "./timing.ts";
import {
	asRecord,
	type CdpConnection,
	type CdpEventWait,
	type CdpParams,
} from "./types.ts";

export interface CdpChannel {
	send(text: string): void;
	/** Nobody waits for this command any more. */
	cancel?(id: number): void;
	close(): void;
}

interface TransportOptions {
	// A direct page socket has no sessionId on the wire. Expose the page ID
	// to listeners just like a flattened browser session.
	targetId?: string;
	timeoutMs?: number;
	onDispatch?(method: string, params: CdpParams): void;
}

const RETRYABLE_TIMEOUT_METHODS = new Set([
	"Accessibility.getFullAXTree",
	"Page.captureScreenshot",
	"Runtime.enable",
]);

interface PendingCommand {
	resolve(value: Record<string, unknown>): void;
	reject(error: unknown): void;
	cleanup(): void;
	sessionId: string | undefined;
}

type EventHandler = (params: CdpParams, sessionId?: string) => void;

class CdpTimeoutError extends Error {}

function timeoutError(
	method: string,
	attempts: number,
	timeoutMs: number,
): Error {
	const seconds = timeoutMs / 1_000;
	if (attempts > 1) {
		return new Error(
			`${method} timed out twice (${seconds}s each). Tab may be unresponsive or suspended.`,
		);
	}
	if (method === "Runtime.evaluate") {
		return new Error(
			`Runtime.evaluate timed out (${seconds}s). Expression or awaited promise may still be running. Check effects before retrying.`,
		);
	}
	return new Error(`Chrome did not answer ${method} within ${seconds}s.`);
}

export class CdpTransport implements CdpConnection {
	readonly #channel: CdpChannel;
	readonly #options: TransportOptions;
	readonly #timeoutMs: number;
	readonly #pending = new Map<number, PendingCommand>();
	readonly #events = new Map<string, Set<EventHandler>>();
	readonly #closeHandlers = new Set<() => void>();
	#closed = false;
	#sequence = 0;
	constructor(channel: CdpChannel, options: TransportOptions = {}) {
		this.#channel = channel;
		this.#options = options;
		this.#timeoutMs = options.timeoutMs ?? 15_000;
	}

	async send(
		method: string,
		params: CdpParams = {},
		sessionId?: string,
		signal?: AbortSignal,
	): Promise<Record<string, unknown>> {
		const attempts = RETRYABLE_TIMEOUT_METHODS.has(method) ? 2 : 1;
		for (let attempt = 1; ; attempt++) {
			try {
				return await this.#sendOnce(method, params, sessionId, signal);
			} catch (error) {
				if (!(error instanceof CdpTimeoutError)) throw error;
				if (attempt === attempts)
					throw timeoutError(method, attempts, this.#timeoutMs);
				await sleep(100, signal);
			}
		}
	}

	// Frame acknowledgements need unique IDs, but no pending response.
	notify(method: string, params: CdpParams) {
		if (this.#closed) throw new Error("CDP is not connected");
		this.#channel.send(
			JSON.stringify({ id: ++this.#sequence, method, params }),
		);
	}

	#sendOnce(
		method: string,
		params: CdpParams,
		sessionId?: string,
		signal?: AbortSignal,
	) {
		signal?.throwIfAborted();
		if (this.#closed) throw new Error("CDP is not connected");
		const id = ++this.#sequence;
		return new Promise<Record<string, unknown>>((resolve, reject) => {
			const giveUp = (reason: unknown) => {
				const pending = this.#take(id);
				if (!pending) return;
				this.#channel.cancel?.(id);
				pending.reject(reason);
			};
			const abort = () =>
				giveUp(signal?.reason ?? new Error(method + " aborted"));
			const timer = setTimeout(
				() => giveUp(new CdpTimeoutError(method)),
				this.#timeoutMs,
			);
			this.#pending.set(id, {
				resolve,
				reject,
				sessionId,
				cleanup: () => {
					clearTimeout(timer);
					signal?.removeEventListener("abort", abort);
				},
			});
			signal?.addEventListener("abort", abort, { once: true });
			try {
				// Frames inside the page have sessions of their own.
				const wireSession =
					sessionId === this.#options.targetId ? undefined : sessionId;
				this.#channel.send(
					JSON.stringify({ id, method, params, sessionId: wireSession }),
				);
				this.#options.onDispatch?.(method, params);
			} catch (error) {
				this.#take(id)?.reject(error);
			}
		});
	}

	#take(id: number) {
		const pending = this.#pending.get(id);
		if (pending) {
			this.#pending.delete(id);
			pending.cleanup();
		}
		return pending;
	}

	receive(raw: string): void {
		if (this.#closed) return;
		let message: CdpParams;
		try {
			message = asRecord(JSON.parse(raw), "CDP message");
		} catch {
			return;
		}
		const id = message["id"];
		if (typeof id === "number") {
			const pending = this.#take(id);
			if (!pending) return;
			try {
				if (message["error"]) {
					const error = asRecord(message["error"], "CDP error")["message"];
					pending.reject(
						new Error(typeof error === "string" ? error : "Unknown CDP error"),
					);
				} else pending.resolve(asRecord(message["result"] ?? {}));
			} catch (error) {
				pending.reject(error);
			}
			return;
		}
		const method = message["method"];
		if (typeof method !== "string") return;
		let params: CdpParams;
		try {
			params = asRecord(message["params"] ?? {}, "CDP event parameters");
		} catch {
			return;
		}
		const sessionId =
			typeof message["sessionId"] === "string"
				? message["sessionId"]
				: this.#options.targetId;
		if (
			method === "Target.detachedFromTarget" &&
			typeof params["sessionId"] === "string"
		) {
			for (const [key, pending] of this.#pending) {
				if (pending.sessionId === params["sessionId"])
					this.#take(key)?.reject(new Error("Tab session detached"));
			}
		}
		for (const handler of [...(this.#events.get(method) ?? [])])
			handler(params, sessionId);
	}

	onEvent(method: string, handler: EventHandler): () => void {
		const handlers = this.#events.get(method) ?? new Set<EventHandler>();
		handlers.add(handler);
		this.#events.set(method, handlers);
		return () => {
			handlers.delete(handler);
			if (!handlers.size) this.#events.delete(method);
		};
	}

	waitForEvent(
		method: string,
		timeout = this.#timeoutMs,
		signal?: AbortSignal,
		sessionId?: string,
	): CdpEventWait {
		const wait = Promise.withResolvers<unknown>();
		const off = this.onEvent(method, (params, id) => {
			if (sessionId === undefined || id === sessionId) wait.resolve(params);
		});
		const disconnect = () => wait.reject(new Error("Chrome disconnected"));
		const offClose = this.onClose(disconnect);
		const offDetached =
			sessionId === undefined
				? undefined
				: this.onEvent("Target.detachedFromTarget", (params) => {
						if (params["sessionId"] === sessionId)
							wait.reject(new Error("Tab session detached"));
					});
		const timer = setTimeout(
			() => wait.reject(new Error("Timeout waiting for event: " + method)),
			timeout,
		);
		const abort = () =>
			wait.reject(signal?.reason ?? new Error("Operation aborted"));
		if (signal?.aborted) abort();
		else if (this.#closed) disconnect();
		else signal?.addEventListener("abort", abort, { once: true });
		const promise = wait.promise.finally(() => {
			off();
			offClose();
			offDetached?.();
			clearTimeout(timer);
			signal?.removeEventListener("abort", abort);
		});
		// A navigation can still be awaiting its command acknowledgement.
		void promise.catch(() => undefined);
		return { promise, cancel: () => wait.resolve(undefined) };
	}

	onClose(handler: () => void) {
		this.#closeHandlers.add(handler);
		return () => this.#closeHandlers.delete(handler);
	}

	close() {
		if (this.#closed) return;
		this.#closed = true;
		for (const id of this.#pending.keys())
			this.#take(id)?.reject(
				new Error("Chrome disconnected; command outcome unknown"),
			);
		this.#events.clear();
		for (const handler of [...this.#closeHandlers]) {
			try {
				handler();
			} catch (error) {
				console.error("Browser close handler failed", error);
			}
		}
		this.#closeHandlers.clear();
		this.#channel.close();
	}
}
