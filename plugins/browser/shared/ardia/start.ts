import { sleep } from "../cdp/timing.ts";
import { type ArdiaBrowser, ArdiaClosedError } from "./browser.ts";
import { openArdia, type RunOnMachine } from "./find.ts";

const OPEN_TIMEOUT_MS = 20_000;

/** Opens Ardia when it's closed, and waits until it lets us in. */
export async function startArdia(
	ardia: ArdiaBrowser,
	run: RunOnMachine,
	signal?: AbortSignal,
) {
	const deadline = Date.now() + OPEN_TIMEOUT_MS;
	for (let opened = false; ; opened = true) {
		try {
			await ardia.allowed(signal);
			return;
		} catch (error) {
			if (!(error instanceof ArdiaClosedError) || Date.now() > deadline)
				throw error;
		}
		if (!opened) await openArdia(run, signal);
		await sleep(500, signal);
	}
}
