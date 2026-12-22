import { McpTimeoutError } from "../mcp-client.ts";

/** A request's time limit. It stands still while the person answers, and starts over at each progress. */
export class Deadline {
	readonly signal: AbortSignal;
	readonly #controller = new AbortController();
	readonly #timeoutMs: number;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#pauses = 0;

	constructor(timeoutMs: number, signal: AbortSignal | undefined) {
		this.#timeoutMs = timeoutMs;
		this.signal = signal
			? AbortSignal.any([this.#controller.signal, signal])
			: this.#controller.signal;
		this.restart();
	}
	get expired(): boolean {
		return this.#controller.signal.aborted;
	}
	restart(): void {
		clearTimeout(this.#timer);
		if (this.#pauses > 0 || !Number.isFinite(this.#timeoutMs)) return;
		this.#timer = setTimeout(
			() => this.#controller.abort(new McpTimeoutError(this.#timeoutMs)),
			this.#timeoutMs,
		);
	}
	pause(): void {
		this.#pauses++;
		clearTimeout(this.#timer);
	}
	resume(): void {
		this.#pauses--;
		this.restart();
	}
	end(): void {
		clearTimeout(this.#timer);
	}
}
