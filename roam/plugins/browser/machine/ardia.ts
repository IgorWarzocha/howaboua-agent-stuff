import { ArdiaBrowser } from "../shared/ardia/browser.ts";
import { ARDIA_LIVE_VIEW } from "../shared/ardia/drawing.ts";
import { findArdia, type RunOnMachine } from "../shared/ardia/find.ts";
import { startArdia } from "../shared/ardia/start.ts";
import { type BrowserControl, pageTarget } from "./control.ts";
import type { BrowserMachine } from "./machine.ts";

const FIND_TIMEOUT_MS = 5_000;

/** The person's Ardia, when that is their default browser on the machine. */
export class UserArdia {
	readonly #machine: BrowserMachine;
	readonly #run: RunOnMachine;
	#found: Promise<ArdiaBrowser | undefined> | undefined;

	constructor(machine: BrowserMachine) {
		this.#machine = machine;
		this.#run = (argv, signal) =>
			machine.exec(argv, signal ?? AbortSignal.timeout(FIND_TIMEOUT_MS));
	}

	#find() {
		if (this.#found) return this.#found;
		const found = findArdia(
			this.#run,
			AbortSignal.timeout(FIND_TIMEOUT_MS),
		).then((command) =>
			command
				? new ArdiaBrowser((args, on) =>
						this.#machine.lines([command, ...args], on),
					)
				: undefined,
		);
		this.#found = found;
		found.catch(() => {
			if (this.#found === found) this.#found = undefined;
		});
		return found;
	}

	async control(): Promise<BrowserControl | undefined> {
		// Without a way in, another browser may still be running.
		const ardia = await this.#find().catch(() => undefined);
		if (!ardia) return undefined;
		return {
			liveView: ARDIA_LIVE_VIEW,
			async targets(signal) {
				const { targetInfos } = await ardia.command(
					"Target.getTargets",
					{},
					signal,
				);
				if (!Array.isArray(targetInfos))
					throw new Error("Invalid CDP target list");
				return targetInfos.flatMap((info) => pageTarget(info, "targetId"));
			},
			async close(targetId, signal) {
				await ardia.command("Target.closeTarget", { targetId }, signal);
			},
			connect: ({ target, ...options }, signal) =>
				ardia.open({ ...options, target: target?.id }, signal),
		};
	}

	/** Looks again: the person may have changed their default browser. */
	async isDefault() {
		const known = this.#found;
		this.#found = undefined;
		try {
			if (await this.#find()) {
				// The same program, with its connections still open.
				if (known && (await known)) this.#found = known;
				return true;
			}
		} catch (error) {
			this.#found = known;
			throw error;
		}
		await (await known)?.close();
		return false;
	}

	/** Opens it when it's closed, and waits until it lets us in. */
	async start(signal: AbortSignal) {
		const ardia = await this.#find();
		if (ardia) await startArdia(ardia, this.#run, signal);
	}

	async release() {
		const ardia = await this.#found?.catch(() => undefined);
		await ardia?.close();
	}
}
