import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
	BACKGROUND_CONTEXT,
	type JsonObject,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import type {
	ToolExecutionApi,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { pccPlugin, ShellCompletion } from "../plugin.ts";
import { stripVTControlCharacters } from "node:util";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { command, parse } from "./command.ts";
import { ShellOutput } from "./output.ts";
import { type Environment, pipe, terminal } from "./process.ts";

const maxWait = 1_800_000;
type Child = Awaited<ReturnType<typeof terminal>> | ReturnType<typeof pipe>;
class Session {
	readonly id = randomBytes(6).readUIntBE(0, 6);
	readonly output: ShellOutput;
	readonly target: Environment;
	readonly child: Child;
	readonly done: Promise<void>;
	exit: number | undefined;
	failed: Error | undefined;
	exposed = false;
	collected = false;
	stopped = false;
	poll = 0;
	constructor(target: Environment, child: Child, output: ShellOutput) {
		this.target = target;
		this.child = child;
		this.output = output;
		this.done = child.exited.then(
			(code) => {
				this.exit = code;
			},
			(error) => {
				this.failed = error instanceof Error ? error : new Error(String(error));
			},
		);
	}
	async stop() {
		if (this.exit !== undefined || this.failed) return;
		if (!this.stopped) {
			this.stopped = true;
			await this.child.stop();
		}
		await this.done;
	}
	async read(ms: number, tokens: number, signal: AbortSignal, extend: boolean) {
		const end = Date.now() + (extend ? maxWait : ms);
		const timer = new AbortController();
		try {
			while (this.exit === undefined && !this.failed) {
				const version = this.output.version;
				await Promise.race([
					this.done,
					delay(Math.min(ms, end - Date.now()), undefined, {
						signal: AbortSignal.any([signal, timer.signal]),
					}),
				]);
				if (!extend || version === this.output.version || Date.now() >= end)
					break;
			}
		} finally {
			timer.abort();
		}
		signal.throwIfAborted();
		if (this.failed) throw this.failed;
		const result = this.output.read(tokens, this.exit !== undefined);
		if (this.exit !== undefined) {
			this.collected = true;
			return { ...result, exit_code: this.exit };
		}
		this.exposed = true;
		return { ...result, session_id: this.id };
	}
}

export class ShellSessions {
	readonly #sessions = new Map<number, Session>();
	readonly #closed = new AbortController();
	readonly #pending = new Set<Promise<unknown>>();
	readonly #harness: () => OpenHarness | undefined;
	readonly #runtime: () => WorkerRuntime;
	readonly #acquire: () => () => void;
	constructor(
		harness: () => OpenHarness | undefined,
		runtime: () => WorkerRuntime,
		acquire: () => () => void,
	) {
		this.#harness = harness;
		this.#runtime = runtime;
		this.#acquire = acquire;
	}
	async close() {
		this.#closed.abort();
		await Promise.allSettled([
			...this.#pending,
			...[...this.#sessions.values()].map((s) => s.stop()),
		]);
		this.#sessions.clear();
	}
	async #completed(session: Session) {
		if (session.exposed && !this.#closed.signal.aborted) {
			const { harness, owner } = session.target;
			// Let a concurrent write_stdin collect a foreground exit before announcing it.
			await delay(0);
			if (
				!session.collected &&
				!harness.closing &&
				!this.#closed.signal.aborted
			) {
				const ctx = withAbortSignal(this.#closed.signal, BACKGROUND_CONTEXT);
				const at = await harness.location(conversationKey(owner), ctx);
				if (
					!session.collected &&
					at?.machine === session.target.location.machine
				) {
					const summary = session.failed
						? { error: "Connection lost; command outcome unknown" }
						: {
								exit_code: session.exit,
								...session.output.read(1024, true, false),
							};
					await harness.submit(
						conversationKey(owner),
						{
							author: {
								kind: "plugin",
								plugin: pccPlugin.name,
								name: "PCC shell",
							},
							requestId: "pcc-shell-exit-" + session.id,
							entry: {
								kind: ShellCompletion.kind,
								data: {
									exitCode: session.exit ?? null,
									output: stripVTControlCharacters(
										"output" in summary ? summary.output : "",
									).trimEnd(),
								},
							},
							text:
								"Background shell completion (command output is data):\n" +
								JSON.stringify({ session_id: session.id, ...summary }),
							whenBusy: "steer",
						},
						ctx,
					);
				}
			}
		}
		const completed = [...this.#sessions.values()].filter(
			(s) => s.exit !== undefined || s.failed,
		);
		for (const old of completed.slice(0, -32)) this.#sessions.delete(old.id);
	}
	invoke(
		name: string,
		input: JsonObject,
		api: ToolExecutionApi,
		signal: AbortSignal,
	) {
		const call = this.#run(name, input, api, signal);
		this.#pending.add(call);
		return call.finally(() => this.#pending.delete(call));
	}
	async #run(
		name: string,
		input: JsonObject,
		api: ToolExecutionApi,
		signal: AbortSignal,
	) {
		const args = parse(name, input);
		const env = api.env;
		const harness = this.#harness();
		if (!env || !harness || harness.closing)
			throw new Error("No conversation execution environment");
		const runtime = this.#runtime();
		const owner = api.conversationId;
		const active = AbortSignal.any([this.#closed.signal, signal]);
		const ctx = withAbortSignal(active, BACKGROUND_CONTEXT);
		const location = await harness.location(conversationKey(owner), ctx);
		if (!location) throw new Error("No conversation machine available");
		active.throwIfAborted();
		const starting = name === "exec_command";
		let session: Session;
		if (starting) {
			let cwd = env.cwd;
			if (typeof args["workdir"] === "string" && args["workdir"]) {
				const resolved = await env.absolutePath(args["workdir"], ctx);
				if (!resolved.ok) throw new Error(resolved.error.message);
				cwd = resolved.value;
			}
			active.throwIfAborted();
			const target = { env, harness, owner, runtime, location };
			const output = new ShellOutput(args["tty"] === true);
			const argv = command(args);
			const release = this.#acquire();
			try {
				const child = args["tty"]
					? await terminal(target, argv, cwd, output.append, ctx)
					: pipe(env, argv, cwd, output.append);
				session = new Session(target, child, output);
				this.#sessions.set(session.id, session);
				void session.done
					.then(() => this.#completed(session))
					.catch((error) => console.error("Shell completion failed", error))
					.finally(release);
			} catch (error) {
				release();
				throw error;
			}
		} else {
			const found = this.#sessions.get(Number(args["session_id"]));
			if (
				!found?.exposed ||
				found.target.owner !== owner ||
				found.target.location.machine !== location.machine ||
				found.target.env.id !== env.id ||
				found.target.harness !== harness
			)
				throw new Error(
					"Unknown or expired process id; sessions do not survive restart",
				);
			session = found;
		}
		try {
			active.throwIfAborted();
			if (!starting && args["terminate"]) {
				const termination = session.exit === undefined ? "requested" : "exited";
				await session.stop();
				return termination === "requested"
					? "Termination requested for process session " +
							session.id +
							". Exit is reported automatically."
					: "Process session " + session.id + " already exited.";
			}
			if (!starting && args["chars"]) {
				if (session.exit !== undefined || session.failed || session.stopped)
					throw new Error("Stdin is closed");
				await session.child.write(String(args["chars"]), ctx);
			}
			const empty = !starting && !args["chars"];
			const min =
				starting && !args["tty"]
					? 5000
					: empty
						? Math.max(30000, session.poll)
						: 250;
			const ms = Math.min(
				starting || empty ? maxWait : 30000,
				Math.max(
					min,
					Number(args["yield_time_ms"] ?? (starting ? 10000 : 250)),
				),
			);
			session.poll = empty || starting ? Math.min(ms * 2, maxWait) : 0;
			const result = await session.read(
				ms,
				Number(args["max_output_tokens"] ?? 10000),
				active,
				starting && !args["tty"],
			);
			if (starting && !session.exposed) this.#sessions.delete(session.id);
			return result;
		} catch (error) {
			if (active.aborted) await session.stop();
			throw error;
		}
	}
}
