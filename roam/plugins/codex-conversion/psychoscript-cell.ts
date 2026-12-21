import { setTimeout as delay } from "node:timers/promises";
import { inspect } from "node:util";
import { withCancel, type Context } from "@earendil-works/pi-roam/v1";
import { Host, Runtime } from "psychoscript";
import {
	type CellOutput,
	outputGlobals,
	printable,
	visibleText,
} from "./cell-output.ts";
import { type CellTools, toolGlobals } from "./cell-tools.ts";
import type { PsychoscriptStore } from "./psychoscript-store.ts";

export type ActiveCell = {
	readonly tools: CellTools;
	readonly id: string;
	readonly controller: AbortController;
	readonly outputs: CellOutput;
	done: Promise<void>;
	error?: string;
	exited: boolean;
	finished: boolean;
};

// Keep structured output bounded independently of Durable's transcript.
function cellText(text: string): string {
	return text.length <= 32_768
		? text
		: text.slice(0, 32_768) +
				"\n[Output truncated. Print a smaller selection.]";
}

export function cellResult(
	cell: ActiveCell,
	finished: boolean,
	allowAudio: boolean,
	notebook?: string,
) {
	const { text, output, codexAudio } = cell.outputs.take(
		allowAudio,
		!finished
			? "Still running (" + cell.id + "). Call wait."
			: cell.error
				? "Error: " + cell.error
				: undefined,
	);
	return {
		output,
		details: {
			...cell.tools.activity.take(cell.id, !finished, notebook),
			...(codexAudio ? { codexAudio } : {}),
		},
		...(cell.error ? { isError: true } : {}),
		structuredOutput: {
			cellId: cell.id,
			...(notebook ? { notebook } : {}),
			text: cellText(text),
			status: !finished ? "running" : cell.error ? "error" : "done",
			...(cell.error ? { error: cellText(visibleText(cell.error)) } : {}),
		},
	};
}

function formatValue(value: unknown): string {
	if (typeof value === "string") return value;
	if (value === undefined) return "undefined";
	if (value === null) return "null";
	try {
		return inspect(printable(value), {
			depth: 4,
			maxArrayLength: 50,
			breakLength: 100,
		});
	} catch {
		return String(value);
	}
}

export const waitForCell = async (
	cell: ActiveCell,
	yieldMs: number,
	context: Context,
) => {
	const timeout = withCancel(context);
	const cancel = () => cell.controller.abort();
	context.abortSignal?.addEventListener("abort", cancel, { once: true });
	try {
		if (context.abortSignal?.aborted) cancel();
		context.abortSignal?.throwIfAborted();
		return await Promise.race([
			cell.done.then(() => true),
			delay(yieldMs, false, { signal: timeout.context.abortSignal }),
		]);
	} finally {
		timeout.cancel();
		await cell.tools.detach();
		context.abortSignal?.removeEventListener("abort", cancel);
	}
};

// Host functions captured in a closure resolve the caller at invocation,
// not the cell that created the closure. Concurrent evaluations use call.key.
export function cellRuntime(
	typescript: boolean,
	store: PsychoscriptStore,
	resolved: Map<string, string>,
	current: (key?: string) => ActiveCell | undefined,
) {
	const active = (key?: string) => {
		const cell = current(key);
		return cell?.controller.signal.aborted ? undefined : cell;
	};
	const text = Host.fn((args: readonly unknown[], call) =>
		active(call.key)?.outputs.text(args.map(formatValue).join(" ")),
	);
	return Runtime.make({
		typescript,
		globalObject: { name: "globalThis" },
		translate: {
			functions: "drop",
			promises: "await",
			arrayBuffers: "preserve",
		},
		limits: { maxValueDepth: 64 },
		globals: () => ({
			text,
			console: { log: text, info: text, debug: text, warn: text, error: text },
			store: Host.fn((callArgs: readonly unknown[], call) => {
				if (!active(call.key)) return;
				const key = String(callArgs[0] ?? "");
				if (!key)
					throw Host.fail(
						"TypeError",
						"store(key, value) requires a non-empty key",
					);
				if (callArgs.length < 2 || callArgs[1] === undefined) {
					store.set(key, undefined);
					return;
				}
				store.set(key, JSON.stringify(callArgs[1]));
			}),
			load: Host.fn((callArgs: readonly unknown[]) => {
				const key = String(callArgs[0] ?? "");
				const raw = store.get(key);
				return raw === undefined ? undefined : JSON.parse(raw);
			}),

			exit: Host.fn((_args, call) => {
				const cell = current(call.key);
				if (cell) {
					cell.exited = true;
					cell.controller.abort();
					throw Host.fail("Exit", "__PCC_EXIT__");
				}
			}),
			...outputGlobals((key) => active(key)?.outputs),
			...toolGlobals((key) => active(key)?.tools, resolved),
		}),
	});
}
