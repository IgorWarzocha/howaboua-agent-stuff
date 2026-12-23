export function waitForTurn<T>(
	promise: Promise<T>,
	signal?: AbortSignal,
): Promise<T> {
	if (!signal) return promise;
	if (signal.aborted) {
		return Promise.reject(signal.reason ?? new Error("Operation aborted"));
	}
	return new Promise<T>((resolveValue, reject) => {
		const abort = () => reject(signal.reason ?? new Error("Operation aborted"));
		signal.addEventListener("abort", abort, { once: true });
		void promise.then(
			(value) => {
				signal.removeEventListener("abort", abort);
				resolveValue(value);
			},
			(error: unknown) => {
				signal.removeEventListener("abort", abort);
				reject(error);
			},
		);
	});
}

// Cancel the wait, not the predecessor. Aborted middle turns never let later
// callers overtake an in-flight operation.
export class SerialQueue {
	#tail = Promise.resolve();
	async run<T>(action: () => Promise<T>, signal?: AbortSignal): Promise<T> {
		signal?.throwIfAborted();
		const previous = this.#tail;
		const turn = Promise.withResolvers<void>();
		this.#tail = previous.then(() => turn.promise);
		try {
			await waitForTurn(previous, signal);
			signal?.throwIfAborted();
			return await action();
		} finally {
			turn.resolve();
		}
	}
	drain() {
		return this.#tail;
	}
}
