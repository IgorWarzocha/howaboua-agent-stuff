import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { runProcess } from "../browser/process.js";
import { ArdiaBrowser, ArdiaClosedError } from "../shared/ardia/browser.js";
import {
	ArdiaCommandMissingError,
	findArdia,
	type RunOnMachine,
} from "../shared/ardia/find.js";
import type { StartArdia } from "../shared/ardia/line.js";
import { startArdia } from "../shared/ardia/start.js";
import { CdpTransport } from "../shared/cdp/transport.js";

const FIND_TIMEOUT_MS = 5_000;
/** Whoever sets one of these has chosen a browser with a debugging port. */
const CHOSEN = ["CDP_PORT", "CDP_HOST", "CDP_PORT_FILE", "CDP_BROWSER"];

const run: RunOnMachine = async ([command = "", ...args], signal) => {
	const { code, stdout } = await runProcess(command, args, signal);
	return { code, output: stdout };
};

function startWith(command: string): StartArdia {
	return async (args, on) => {
		const child = spawn(command, args, { stdio: ["pipe", "pipe", "ignore"] });
		createInterface({ input: child.stdout }).on("line", on.line);
		child.on("error", on.exit);
		child.on("exit", on.exit);
		// Writing to a command that just ended is reported by its exit.
		child.stdin.on("error", () => undefined);
		return {
			write: (line) => void child.stdin.write(line + "\n"),
			close: () => void child.stdin.end(),
		};
	};
}

/** The person's Ardia, when that is their default browser. */
async function userArdia(
	signal?: AbortSignal,
): Promise<ArdiaBrowser | undefined> {
	if (process.platform !== "linux" || CHOSEN.some((name) => process.env[name]))
		return undefined;
	const timeout = AbortSignal.timeout(FIND_TIMEOUT_MS);
	const command = await findArdia(
		run,
		signal ? AbortSignal.any([signal, timeout]) : timeout,
	).catch((error: unknown) => {
		// Who can't say what their default browser is may still have one running.
		if (error instanceof ArdiaCommandMissingError || signal?.aborted)
			throw error;
		return undefined;
	});
	return command ? new ArdiaBrowser(startWith(command)) : undefined;
}

export interface ArdiaConnection {
	cdp: CdpTransport;
	/** Ends what Ardia keeps running for us. */
	end(): Promise<void>;
}

export async function connectUserArdia(
	signal?: AbortSignal,
): Promise<ArdiaConnection | undefined> {
	const ardia = await userArdia(signal).catch((error: unknown) => {
		// Never opened here. Another browser may be running.
		if (error instanceof ArdiaCommandMissingError) return undefined;
		throw error;
	});
	if (!ardia) return undefined;
	let cdp: CdpTransport | undefined;
	try {
		const channel = await ardia.open(
			{
				role: "agent",
				receive: (text) => cdp?.receive(text),
				closed: () => cdp?.close(),
			},
			signal,
		);
		cdp = new CdpTransport(channel);
		return { cdp, end: () => ardia.close() };
	} catch (error) {
		await ardia.close();
		if (error instanceof ArdiaClosedError)
			throw new Error(error.message + ". Run start to open Ardia", {
				cause: error,
			});
		throw error;
	}
}

/** Opens Ardia and waits until it lets us in. False when it isn't the default. */
export async function startUserArdia(signal?: AbortSignal): Promise<boolean> {
	const ardia = await userArdia(signal);
	if (!ardia) return false;
	try {
		await startArdia(ardia, run, signal);
		return true;
	} finally {
		await ardia.close();
	}
}
