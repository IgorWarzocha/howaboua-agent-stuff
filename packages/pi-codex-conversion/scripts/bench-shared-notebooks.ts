// node --import tsx scripts/bench-shared-notebooks.ts direct|shared [ts|psychoscript-notebook]
import { execFileSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { prepareCodeModeToolInput } from "../src/tools/code-mode/tool-input.ts";
import type {
	CodeModeExecutionClient,
	NotebookClientOptions,
} from "../src/tools/execution/runtime.ts";
import type { ToolExecutionContext } from "../src/tools/code-mode/types.ts";
import { TsNotebookClient } from "../src/tools/ts-mode/client.ts";
import { PsychoscriptNotebookClient } from "../src/tools/psychoscript-mode/notebook-client.ts";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
const CALLS = Number(process.env["BENCH_CALLS"] ?? 500);
const WARMUP = 3;

// Same repeatable store/load cell as bench-code-modes.ts.
const SOURCE = `store("held", await Promise.resolve((() => {
  var loaded = load("held");
  return typeof loaded === "string" ? loaded : "x".repeat(100000);
})()));
text(String(load("held")).length);`;

function executionContext(cwd: string): ToolExecutionContext {
	return {
		cwd,
		toolCallId: "bench",
		extensionContext: {
			cwd,
			sessionManager: { getSessionId: () => "bench", getBranch: () => [] },
		} as unknown as ExtensionContext,
	};
}

function percentile(values: number[], ratio: number): number {
	const sorted = [...values].sort((left, right) => left - right);
	const index = Math.min(
		sorted.length - 1,
		Math.max(0, Math.ceil(sorted.length * ratio) - 1),
	);
	return sorted[index] ?? 0;
}

function bytes(dir: string): number {
	return readdirSync(dir, { withFileTypes: true }).reduce((total, file) => {
		const path = join(dir, file.name);
		return total + (file.isDirectory() ? bytes(path) : statSync(path).size);
	}, 0);
}

const mode = process.argv[2];
if (mode !== "direct" && mode !== "shared")
	throw new Error("Specify direct or shared");
const args = [...process.execArgv, fileURLToPath(import.meta.url), mode];
const shared =
	mode === "shared"
		? (await import("../src/tools/execution/shared-notebook.ts")).sharedNotebook
		: undefined;

async function trial(
	kind: "ts" | "psychoscript-notebook",
	root: string,
	restoreBytes?: number,
) {
	const cwd = join(root, "repo");
	const context = executionContext(cwd);
	const options = {
		agentDir: join(root, restoreBytes === 100000 ? "small" : "agent"),
		maxHeapMiB: 256,
		prepareToolInput: prepareCodeModeToolInput,
	};
	const create = (opts: NotebookClientOptions) =>
		kind === "ts"
			? new TsNotebookClient(opts)
			: new PsychoscriptNotebookClient(opts);
	const open = (): CodeModeExecutionClient =>
		shared ? shared(kind, "bench", options, create) : create(options);
	const read = "text(String(load('held')).length)";
	const start = performance.now();
	let client = open();
	async function cell(source: string, length = 100000) {
		const response = await client.execute(source, context);
		if (
			response.kind !== "result" ||
			response.errorText ||
			!response.contentItems.some(
				(item) =>
					item.type === "input_text" && item.text?.trim() === String(length),
			)
		)
			throw new Error(JSON.stringify(response).slice(0, 500));
	}
	async function checkpoint(cells: number, bindingBytes: number) {
		if (!client.controlNotebook) throw new Error("Missing notebook controls");
		const t = performance.now();
		await client.controlNotebook({ action: "checkpoint" }, context);
		return {
			cells,
			bindingBytes,
			ms: performance.now() - t,
			agentBytes: bytes(options.agentDir),
		};
	}
	async function seed() {
		await cell(SOURCE);
		const coldMs = performance.now() - start;
		for (let i = 1; i < WARMUP; i++) await cell(SOURCE);
		// Psychoscript's store is live-only. Measure durable data via a binding on both engines.
		await cell('let payload = String(load("held"));' + read);
		const small = await checkpoint(WARMUP + 1, 100000);
		return { coldMs, small };
	}
	const readPayload = "text(payload.length)";
	async function reopen(length: number) {
		await client.shutdown();
		const freshReopenMs = Number(
			execFileSync(process.execPath, [...args, kind, root, String(length)], {
				encoding: "utf8",
			}),
		);
		if (!(freshReopenMs > 0)) throw new Error("Missing fresh reopen timing");
		const t = performance.now();
		client = open();
		await cell(readPayload, length);
		return { reopenMs: performance.now() - t, freshReopenMs };
	}
	try {
		if (restoreBytes !== undefined) {
			await cell(readPayload, restoreBytes);
			console.log(performance.now() - start);
			return;
		}
		const { coldMs, small } = await seed();
		const times = [];
		const warm = performance.now();
		for (let i = 0; i < CALLS; i++) {
			const t = performance.now();
			await cell(SOURCE);
			times.push(performance.now() - t);
		}
		const callsPerSecond = (CALLS * 1000) / (performance.now() - warm);
		await cell('payload="y".repeat(1000000);' + readPayload, 1000000);
		const large = await checkpoint(WARMUP + CALLS + 2, 1000000);
		const largeReopen = await reopen(1000000);
		// Repeat the short history separately so the warm run keeps its original session.
		await client.shutdown();
		options.agentDir = join(root, "small");
		client = open();
		await seed();
		const smallReopen = await reopen(100000);
		console.log(
			JSON.stringify({
				mode,
				kind,
				coldMs,
				small: { ...small, ...smallReopen },
				calls: CALLS,
				p50Ms: percentile(times, 0.5),
				p95Ms: percentile(times, 0.95),
				callsPerSecond,
				large: { ...large, ...largeReopen },
			}),
		);
	} finally {
		await client.shutdown();
	}
}

const kind = process.argv[3];
if (kind === "ts" || kind === "psychoscript-notebook") {
	const existing = process.argv[4];
	if (existing) await trial(kind, existing, Number(process.argv[5]));
	else {
		const root = await mkdtemp(join(tmpdir(), "bench-notebook-"));
		try {
			execFileSync("git", ["init", "-q", join(root, "repo")]);
			await trial(kind, root);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	}
} else if (kind === undefined) {
	for (let round = 0; round < 3; round++) {
		for (const engine of ["ts", "psychoscript-notebook"])
			execFileSync(process.execPath, [...args, engine], { stdio: "inherit" });
	}
} else throw new Error("Unknown notebook kind: " + kind);
