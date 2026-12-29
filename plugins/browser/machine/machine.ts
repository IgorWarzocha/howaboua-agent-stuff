import { type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import {
	ThisDevice,
	type Machine as MachineInterface,
} from "@earendil-works/pi-roam/v1/environments";
import type {
	MachineEnvironment,
	MachineProcess,
	MachineProcessOptions,
} from "@earendil-works/pi-roam/v1/worker/environments";
import type { InterfaceHeld } from "@earendil-works/pi-roam/v1/worker/harness";
import { sleep } from "../shared/cdp/timing.ts";

const CLOSE_MS = 3_000;

export type Machine = InterfaceHeld<typeof MachineInterface>;

export function permitted(machine: Machine) {
	return (
		machine.granted.has("work") &&
		machine.ref.state.value.kind === "live" &&
		machine.ref.granted.has("work")
	);
}

// The worker's WebSocket cannot reach an SSH machine's loopback. This pipe
// only transports CDP messages. Roam owns machine identity and credentials.
const RELAY = String.raw`
import {createInterface} from "node:readline";
const socket=new WebSocket(process.argv[1]);
socket.onerror=()=>process.exit(1);
socket.onclose=()=>process.exit(0);
socket.onmessage=({data})=>process.stdout.write(JSON.stringify(data)+"\n");
socket.onopen=()=>{
 const input=createInterface({input:process.stdin});
 input.on("line",line=>socket.send(line));
 input.on("close",()=>socket.close());
 process.stdout.write("ready\n");
};
`;

export type Channel = { send(text: string): void; close(): void };

// Roam's SSH process capability also works on machines without pi-env http.
// Run discovery there with the same runtime as the WebSocket relay.
const DISCOVER = String.raw`
try{
 const response=await fetch(process.argv[1],{method:process.argv[2],redirect:"error"});
 process.stdout.write(response.status+"\n");
 let size=0;
 for await(const bytes of response.body){
 if((size+=bytes.length)>8_000_000)process.exit(2);
 process.stdout.write(bytes);
 }
}catch{process.exit(1)}
`;

export class BrowserMachine {
	readonly machine: Machine;
	readonly entry: MachineEnvironment;
	readonly #lifetime = new AbortController();
	readonly #children = new Set<MachineProcess>();
	readonly #context: Context;
	constructor(machine: Machine, entry: MachineEnvironment, context: Context) {
		this.#context = context;
		this.machine = machine;
		this.entry = entry;
	}
	check() {
		if (this.#lifetime.signal.aborted || !permitted(this.machine))
			throw new Error("Browser machine no longer available here");
	}
	/** `last` may still use the machine, for a moment. */
	async close(last?: Promise<unknown>) {
		if (last)
			await Promise.race([last, sleep(CLOSE_MS)]).catch(() => undefined);
		this.#lifetime.abort();
		for (const child of this.#children) child.close();
		this.#children.clear();
	}

	async fetch(url: string, init: RequestInit) {
		this.check();
		const signal = AbortSignal.any([
			this.#lifetime.signal,
			...(init.signal ? [init.signal] : []),
		]);
		if (this.machine.kind === ThisDevice.name)
			return this.entry.fetch(
				this.machine.thing,
				this.machine.workspace,
				url,
				{ ...init, signal },
				withAbortSignal(signal, this.#context),
			);
		const decoder = new TextDecoder();
		let raw = "";
		const child = await this.start(
			{
				argv: [
					"node",
					"--input-type=module",
					"-e",
					DISCOVER,
					"--",
					url,
					init.method ?? "GET",
				],
				onStdout: (bytes) => {
					raw += decoder.decode(bytes, { stream: true });
				},
			},
			signal,
		);
		const abort = () => child.close();
		signal.addEventListener("abort", abort, { once: true });
		try {
			if (signal.aborted) abort();
			const code = await child.exited;
			if (code === 2) throw new Error("CDP discovery response exceeded 8 MB");
			if (code !== 0)
				throw new Error("Cannot reach CDP on " + this.machine.ref.name.value);
			raw += decoder.decode();
			const end = raw.indexOf("\n");
			if (end !== 3) throw new Error("Invalid CDP discovery response");
			return new Response(raw.slice(end + 1), {
				status: Number(raw.slice(0, end)),
			});
		} finally {
			signal.removeEventListener("abort", abort);
		}
	}

	/** Runs a short Node script on the machine and collects what it prints. */
	run(script: string, args: string[], signal: AbortSignal) {
		return this.exec(
			["node", "--input-type=module", "-e", script, "--", ...args],
			signal,
		);
	}

	/** Runs a program on the machine and collects what it prints. */
	async exec(argv: string[], signal: AbortSignal) {
		const decoder = new TextDecoder();
		let output = "";
		const child = await this.start(
			{
				argv,
				onStdout: (bytes) => {
					output += decoder.decode(bytes, { stream: true });
				},
			},
			signal,
		);
		const abort = () => child.close();
		signal.addEventListener("abort", abort, { once: true });
		try {
			if (signal.aborted) abort();
			const code = await child.exited;
			signal.throwIfAborted();
			return { code, output };
		} finally {
			signal.removeEventListener("abort", abort);
		}
	}

	/** Runs a program that talks in lines, for as long as the machine is here. */
	async lines(argv: string[], on: { line(text: string): void; exit(): void }) {
		const decoder = new TextDecoder();
		let rest = "";
		const child = await this.start(
			{
				argv,
				onStdout: (bytes) => {
					const lines = (rest + decoder.decode(bytes, { stream: true })).split(
						"\n",
					);
					rest = lines.pop() ?? "";
					for (const line of lines) on.line(line);
				},
			},
			this.#lifetime.signal,
		);
		const exit = () => {
			if (rest) on.line(rest);
			rest = "";
			on.exit();
		};
		void child.exited.then(exit, exit);
		return {
			write: (line: string) => child.write(line + "\n"),
			close: () => child.close(),
		};
	}

	async start(options: MachineProcessOptions, abort: AbortSignal) {
		this.check();
		const signal = AbortSignal.any([abort, this.#lifetime.signal]);
		signal.throwIfAborted();
		const { thing, workspace } = this.machine;
		const child = await this.entry.process(
			thing,
			workspace,
			{ machine: thing, folder: "/" },
			options,
			withAbortSignal(signal, this.#context),
		);
		this.#children.add(child);
		const cleanup = () => this.#children.delete(child);
		void child.exited.then(cleanup, cleanup);
		if (signal.aborted || !permitted(this.machine)) {
			child.close();
			throw new Error("Browser machine operation was interrupted");
		}
		return child;
	}

	async connect(
		url: string,
		signal: AbortSignal,
		message: (line: string) => void,
		onClose: () => void,
	): Promise<Channel> {
		const decoder = new TextDecoder();
		const ready = Promise.withResolvers<void>();
		let buffer = "";
		let ended = false;
		const child = await this.start(
			{
				argv: ["node", "--input-type=module", "-e", RELAY, "--", url],
				onStdout: (bytes) => {
					if (ended) return;
					buffer += decoder.decode(bytes, { stream: true });
					let end: number;
					while ((end = buffer.indexOf("\n")) >= 0) {
						const line = buffer.slice(0, end);
						buffer = buffer.slice(end + 1);
						if (line === "ready") {
							ready.resolve();
							continue;
						}
						try {
							const frame: unknown = JSON.parse(line);
							if (typeof frame !== "string")
								throw new Error("Invalid browser frame");
							message(frame);
						} catch {
							ready.reject(new Error("Invalid browser relay output"));
							onClose();
							return;
						}
					}
				},
			},
			signal,
		);
		const finish = () => {
			if (ended) return;
			ended = true;
			ready.reject(
				new Error(
					"CDP relay closed. Check Node 22+ and the browser endpoint on the selected machine.",
				),
			);
			onClose();
		};
		void child.exited.then(finish, finish);
		const close = () => {
			ended = true;
			child.close();
		};
		const abort = () => {
			close();
			ready.reject(signal.reason);
		};
		signal.addEventListener("abort", abort, { once: true });
		try {
			if (signal.aborted) abort();
			await ready.promise;
			if (ended) throw new Error("CDP relay disconnected during startup");
			return {
				send: (text) => {
					this.check();
					child.write(text + "\n");
				},
				close,
			};
		} catch (error) {
			close();
			throw error;
		} finally {
			signal.removeEventListener("abort", abort);
		}
	}
}
