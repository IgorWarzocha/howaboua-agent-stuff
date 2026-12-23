// Programs a session's worker runs for servers here. What they write comes in over `McpPrograms`, and they read what
// is queued for them. Kept in memory: a program ends with its session, or with either side of the relay.
import { randomUUID } from "node:crypto";
import {
	type Context,
	untilAborted,
	type Writable,
} from "@earendil-works/pi-roam/v1";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { JsonRpcMessage, McpTransport } from "@earendil-works/pi-mcp";
import { McpPrograms } from "../session-files.ts";
import type { RoamFacetHost } from "../plugin.ts";
import { ownWorker } from "./own-worker.ts";

const MAX_LINE_CHARS = 32 * 1024 * 1024;

type Wanted = { run: string; link: string }[];

class SessionPrograms {
	readonly #running = new Map<string, RelayTransport>();
	/** What the worker's side shows, while it is there. */
	#wanted: Writable<Wanted> | undefined;

	attach(wanted: Writable<Wanted> | undefined): void {
		this.#wanted = wanted;
		if (!wanted) for (const program of this.#running.values()) program.end("");
		this.#tell();
	}
	add(program: RelayTransport): void {
		this.#running.set(program.run, program);
		this.#tell();
	}
	remove(run: string): void {
		if (this.#running.delete(run)) this.#tell();
	}
	get(run: string): RelayTransport | undefined {
		return this.#running.get(run);
	}
	#tell(): void {
		this.#wanted?.set(
			[...this.#running.values()].map(({ link, run }) => ({ run, link })),
		);
	}
}

const sessions = new Map<SessionId, SessionPrograms>();

function programsOf(session: SessionId): SessionPrograms {
	let programs = sessions.get(session);
	if (!programs) sessions.set(session, (programs = new SessionPrograms()));
	return programs;
}

/** MCP's messages with a program, one per line. */
export class RelayTransport implements McpTransport {
	readonly run = randomUUID();
	readonly link: string;
	readonly #programs: SessionPrograms;
	readonly #messages = new Set<(message: JsonRpcMessage) => void>();
	readonly #errors = new Set<(error: Error) => void>();
	readonly #closes = new Set<() => void>();
	#input: string[] = [];
	#more = Promise.withResolvers<void>();
	#line = "";
	#ended = false;
	stderr = "";

	constructor(session: SessionId, link: string) {
		this.link = link;
		this.#programs = programsOf(session);
	}

	start(): Promise<void> {
		this.#programs.add(this);
		return Promise.resolve();
	}
	send(message: JsonRpcMessage): Promise<void> {
		if (this.#ended) return Promise.reject(new Error("The program ended"));
		this.#input.push(`${JSON.stringify(message)}\n`);
		this.#more.resolve();
		return Promise.resolve();
	}
	close(): Promise<void> {
		this.end("");
		return Promise.resolve();
	}
	onMessage(listener: (message: JsonRpcMessage) => void) {
		return listen(this.#messages, listener);
	}
	onError(listener: (error: Error) => void) {
		return listen(this.#errors, listener);
	}
	onClose(listener: () => void) {
		return listen(this.#closes, listener);
	}

	async next(context: Context): Promise<string | null> {
		while (this.#input.length === 0 && !this.#ended) {
			this.#more = Promise.withResolvers();
			await Promise.race([this.#more.promise, untilAborted(context)]);
			context.abortSignal?.throwIfAborted();
		}
		if (this.#ended) return null;
		const text = this.#input.join("");
		this.#input = [];
		return text;
	}
	take(text: string): void {
		const lines = (this.#line + text).split("\n");
		this.#line = lines.pop() ?? "";
		if (this.#line.length > MAX_LINE_CHARS) {
			this.end("The program sent too much at once");
			return;
		}
		for (const line of lines) {
			if (!line.trim()) continue;
			let message: JsonRpcMessage;
			try {
				message = JSON.parse(line) as JsonRpcMessage;
			} catch {
				this.#fail(new Error("The program wrote something that isn't JSON"));
				continue;
			}
			for (const listener of [...this.#messages]) listener(message);
		}
	}
	end(why: string): void {
		if (this.#ended) return;
		this.#ended = true;
		this.#more.resolve();
		this.#programs.remove(this.run);
		if (why) this.#fail(new Error(why));
		for (const listener of [...this.#closes]) listener();
	}
	#fail(error: Error): void {
		for (const listener of [...this.#errors]) listener(error);
	}
}

function listen<T>(all: Set<T>, listener: T): () => void {
	all.add(listener);
	return () => {
		all.delete(listener);
	};
}

export function servePrograms(host: RoamFacetHost): void {
	host.serve(
		McpPrograms,
		({ session }, _principal, _admitted, self) => {
			const programs = programsOf(session);
			const wanted = self.writable<Wanted>([]);
			self.onLive(async (context) => {
				programs.attach(wanted);
				try {
					await untilAborted(context);
				} finally {
					programs.attach(undefined);
				}
			});
			return {
				wanted: self.derive([wanted], ([value]) => value),
				input: async ({ run }, ctx) => programs.get(run)?.next(ctx) ?? null,
				output: async ({ run, text }) => {
					programs.get(run)?.take(text);
					return null;
				},
				ended: async ({ run, stderr, why }) => {
					const program = programs.get(run);
					if (program) {
						program.stderr = stderr || why;
						program.end(why);
					}
					return null;
				},
			};
		},
		{ admit: ownWorker },
	);
}
