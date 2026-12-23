// Runs the programs Pi's server wants for this session's mcp.json servers, where the session works.
import {
	BACKGROUND_CONTEXT,
	type Context,
	type Reference,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import type { MachineProcessStarter } from "@earendil-works/pi-roam/v1/worker/environments";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import type { McpPrograms } from "../session-files.ts";
import { errorMessage } from "../shared/protocol.ts";
import type { Program } from "./place-config.ts";

/** How long a program may take to end once it has nothing more to read. */
const END_MS = 2_000;
const STDERR_CHARS = 4_096;

export interface ProgramParts {
	readonly programs: Reference<typeof McpPrograms>;
	readonly starter: () => MachineProcessStarter | undefined;
	readonly harness: () => OpenHarness | undefined;
	readonly inHarness: (context: Context) => Context;
	readonly programOf: (
		link: string,
	) => { readonly location: Location; readonly program: Program } | undefined;
}

/** Follows what is wanted until `context` ends, which ends the programs too. */
export class RunningPrograms {
	readonly #parts: ProgramParts;
	readonly #running = new Map<
		string,
		{ cancel: () => void; done: Promise<void> }
	>();

	constructor(parts: ProgramParts) {
		this.#parts = parts;
	}

	follow(
		wanted: readonly { readonly run: string; readonly link: string }[],
		context: Context,
	): void {
		for (const [run, { cancel }] of this.#running)
			if (!wanted.some((one) => one.run === run)) cancel();
		for (const { link, run } of wanted) {
			if (this.#running.has(run)) continue;
			const { cancel, context: own } = withCancel(context);
			const done = this.#run(run, link, own).finally(() => {
				cancel();
				this.#running.delete(run);
			});
			this.#running.set(run, { cancel, done });
		}
	}

	async close(): Promise<void> {
		const all = [...this.#running.values()];
		for (const { cancel } of all) cancel();
		await Promise.all(all.map(({ done }) => done));
	}

	async #run(run: string, link: string, context: Context): Promise<void> {
		const { programs } = this.#parts;
		let stderr = "";
		let why = "";
		/** Sent one after another: the order of what a program writes matters. */
		let sending: Promise<unknown> = Promise.resolve();
		try {
			const process = await this.#start(link, context, {
				onStdout: (text) => {
					sending = sending.then(() =>
						programs.output({ run, text }, BACKGROUND_CONTEXT),
					);
					// Seen below, once the program has ended.
					sending.catch(() => undefined);
				},
				onStderr: (text) => {
					stderr = (stderr + text).slice(-STDERR_CHARS);
				},
			});
			try {
				const reading = (async () => {
					for (;;) {
						const text = await programs.input({ run }, context);
						if (text === null) return;
						process.write(text);
					}
				})();
				await Promise.race([reading, process.exited]);
				process.closeStdin();
				let timer: ReturnType<typeof setTimeout> | undefined;
				await Promise.race([
					process.exited,
					new Promise((resolve) => {
						timer = setTimeout(resolve, END_MS);
					}),
				]);
				clearTimeout(timer);
				await sending;
			} finally {
				process.close();
				await process.exited.catch(() => undefined);
			}
		} catch (error) {
			if (!context.abortSignal?.aborted) why = errorMessage(error);
		}
		await programs
			.ended({ run, why, stderr }, BACKGROUND_CONTEXT)
			.catch(() => undefined);
	}

	async #start(
		link: string,
		own: Context,
		to: { onStdout(text: string): void; onStderr(text: string): void },
	) {
		const { harness: open, inHarness, programOf, starter: ready } = this.#parts;
		const found = programOf(link);
		const harness = open();
		const starter = ready();
		if (!found || !harness || !starter)
			throw new Error("The session isn't ready to start it");
		const { location, program } = found;
		const context = inHarness(own);
		const nowhere = () =>
			new Error("The agents can't work on this machine here");
		let env = await harness.env(location, context);
		if (env && program.cwd !== undefined) {
			const folder = await env.absolutePath(program.cwd, context);
			if (!folder.ok) throw folder.error;
			env = await harness.env(
				{ machine: location.machine, folder: folder.value },
				context,
			);
		}
		if (!env) throw nowhere();
		context.abortSignal?.throwIfAborted();
		const out = new TextDecoder();
		const err = new TextDecoder();
		return starter.start(
			env,
			{
				argv: [program.command, ...program.args],
				env: program.env,
				onStdout: (bytes) => to.onStdout(out.decode(bytes, { stream: true })),
				onStderr: (bytes) => to.onStderr(err.decode(bytes, { stream: true })),
			},
			context,
		);
	}
}
