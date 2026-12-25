import { asRecord } from "../cdp/types.ts";
import { answerText } from "./answer.ts";

/** A running `ardia mcp` that takes and gives one JSON message per line. */
export interface ArdiaProcess {
	write(line: string): void;
	close(): void;
}

/** Starts Ardia's command on the machine the browser runs on. */
export type StartArdia = (
	args: string[],
	on: { line(text: string): void; exit(): void },
) => Promise<ArdiaProcess>;

type Pending = { resolve(text: string): void; reject(error: Error): void };

const START_MS = 15_000;
const CLOSED = "Ardia's connection closed; command outcome unknown";

/**
 * One Ardia session. Ardia works through a tab's commands one at a time, so
 * whatever must get through while another command hangs needs its own line.
 */
export class ArdiaLine {
	readonly #pending = new Map<number, Pending>();
	readonly #lost = new Set<() => void>();
	#process: ArdiaProcess | undefined;
	#sequence = 0;
	#closed = false;
	#ending = false;

	static async open(start: StartArdia, session: string): Promise<ArdiaLine> {
		const line = new ArdiaLine();
		line.#process = await start(["mcp", "--session", session], {
			line: (text) => line.#receive(text),
			exit: () => line.close(),
		});
		if (line.#closed) line.#process.close();
		const timer = setTimeout(() => line.close(), START_MS);
		try {
			await line.#request("initialize", {
				protocolVersion: "2025-11-25",
				capabilities: {},
				clientInfo: { name: "howaboua-browser", version: "1" },
			});
			line.#write({ method: "notifications/initialized" });
			return line;
		} catch (error) {
			line.close();
			throw error;
		} finally {
			clearTimeout(timer);
		}
	}

	get closed() {
		return this.#closed;
	}

	/** Runs `ardia browse cdp` with these arguments. */
	cdp(args: string[], signal?: AbortSignal): Promise<string> {
		return this.#act("cdp", args, signal);
	}

	/** Ends the session, so Ardia doesn't keep it around for an hour. */
	async end() {
		if (this.#ending) return;
		// Anything still running would make Ardia start the session again.
		for (const id of this.#pending.keys()) this.#cancel(id);
		const running = [...this.#pending.values()];
		this.#pending.clear();
		this.#ending = true;
		for (const { reject } of running) reject(new Error(CLOSED));
		await this.#act("close", [], AbortSignal.timeout(2_000)).catch(
			() => undefined,
		);
		this.close();
	}

	onLost(handler: () => void) {
		this.#lost.add(handler);
	}

	close() {
		if (this.#closed) return;
		this.#closed = true;
		this.#process?.close();
		for (const { reject } of this.#pending.values()) reject(new Error(CLOSED));
		this.#pending.clear();
		for (const handler of this.#lost) handler();
		this.#lost.clear();
	}

	/** A tab's next command waits until this one is gone. */
	#cancel(id: number) {
		this.#write({
			method: "notifications/cancelled",
			params: { requestId: id },
		});
	}

	#act(command: string, args: string[], signal?: AbortSignal) {
		if (this.#ending && command !== "close")
			return Promise.reject(new Error(CLOSED));
		return this.#request(
			"tools/call",
			{ name: "browser_act", arguments: { command, args, full: true } },
			signal,
		);
	}

	#write(message: Record<string, unknown>) {
		this.#process?.write(JSON.stringify({ jsonrpc: "2.0", ...message }));
	}

	#request(
		method: string,
		params: Record<string, unknown>,
		signal?: AbortSignal,
	) {
		if (this.#closed)
			return Promise.reject(new Error("Ardia's connection is closed"));
		if (signal?.aborted) return Promise.reject(signal.reason);
		const id = ++this.#sequence;
		return new Promise<string>((resolve, reject) => {
			const abort = () => {
				if (!this.#pending.delete(id)) return;
				this.#cancel(id);
				reject(signal?.reason);
			};
			const done = () => signal?.removeEventListener("abort", abort);
			this.#pending.set(id, {
				resolve: (text) => (done(), resolve(text)),
				reject: (error) => (done(), reject(error)),
			});
			signal?.addEventListener("abort", abort, { once: true });
			this.#write({ id, method, params });
		});
	}

	#receive(text: string) {
		let message: Record<string, unknown>;
		try {
			message = asRecord(JSON.parse(text));
		} catch {
			return;
		}
		const id = message["id"];
		if (typeof id !== "number") return;
		const pending = this.#pending.get(id);
		if (!pending) return;
		this.#pending.delete(id);
		try {
			if (message["error"])
				throw new Error(String(asRecord(message["error"])["message"]));
			pending.resolve(answerText(asRecord(message["result"])));
		} catch (error) {
			pending.reject(error instanceof Error ? error : new Error(String(error)));
		}
	}
}
