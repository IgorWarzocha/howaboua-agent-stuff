// Run in the package: node --import tsx scripts/bench-shared-notebooks.ts ordinary|shared [ts|psychoscript-notebook]
// For a pre-feature comparison copy this file to the same path at the baseline revision and run with "direct".
// Set TMPDIR to a disk-backed directory for representative journal and save timings.
import { execFileSync, fork } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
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
if (!Number.isSafeInteger(CALLS) || CALLS < 1)
	throw new Error("Invalid BENCH_CALLS");
const WARMUP = 3;

// Same repeatable store/load cell as bench-code-modes.ts.
const SOURCE = `store("held", await Promise.resolve((() => {
  var loaded = load("held");
  return typeof loaded === "string" ? loaded : "x".repeat(100000);
})()));
text(String(load("held")).length);`;

function executionContext(cwd: string, session: string): ToolExecutionContext {
	return {
		cwd,
		toolCallId: "bench",
		extensionContext: {
			cwd,
			sessionManager: { getSessionId: () => session, getBranch: () => [] },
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
if (mode !== "direct" && mode !== "ordinary" && mode !== "shared")
	throw new Error("Specify direct, ordinary or shared");
const args = [...process.execArgv, fileURLToPath(import.meta.url), mode];
const shared =
	mode !== "direct"
		? (await import("../src/tools/execution/shared-notebook.ts")).sharedNotebook
		: undefined;

type Kind = "ts" | "psychoscript-notebook";

// Sample outside cell timings, including the TS compiler and kernel, not just Node.
function treeKiB(pid = process.pid): number | undefined {
	if (process.platform !== "linux") return undefined;
	const dir = "/proc/" + pid;
	const status = readFileSync(join(dir, "status"), "utf8");
	let total = Number(/VmRSS:\s+(\d+)/.exec(status)?.[1] ?? 0);
	for (const child of readFileSync(
		join(dir, "task", String(pid), "children"),
		"utf8",
	).match(/\d+/g) ?? []) {
		total += treeKiB(Number(child)) ?? 0;
	}
	return total;
}

async function warm(cell: (source: string) => Promise<void>, sample = true) {
	const times = [];
	let peak = 0;
	for (let i = 0; i < CALLS; i++) {
		const t = performance.now();
		await cell(SOURCE);
		times.push(performance.now() - t);
		if (sample && (i % 50 === 0 || i === CALLS - 1))
			peak = Math.max(peak, treeKiB() ?? 0);
	}
	return {
		calls: CALLS,
		p50Ms: percentile(times, 0.5),
		p95Ms: percentile(times, 0.95),
		callsPerSecond: (CALLS * 1000) / times.reduce((sum, t) => sum + t, 0),
		sampledPeakTreeMiB: peak ? peak / 1024 : undefined,
	};
}

// Another Pi process, same worktree and agent directory but a separate notebook.
async function withWriter(
	kind: Kind,
	root: string,
	cell: (source: string) => Promise<void>,
) {
	const writer = fork(fileURLToPath(import.meta.url), [
		mode!,
		kind,
		root,
		"writer",
	]);
	let saves = 0;
	const ready = Promise.withResolvers<void>();
	writer.on("message", (message) => {
		if (message === "ready") ready.resolve();
		if (typeof message === "number") saves = message;
	});
	const closed = new Promise<void>((resolve) => {
		writer.once("error", ready.reject);
		writer.once("close", (code) => {
			if (code !== 0) saves = 0;
			ready.reject(new Error("Writer failed to start"));
			resolve();
		});
	});
	let result;
	try {
		await ready.promise;
		result = await warm(cell, false);
	} finally {
		if (writer.connected) writer.send("stop");
		await closed;
	}
	if (!saves) throw new Error("No concurrent saves");
	return { ...result, saves };
}

async function trial(kind: Kind, root: string, task?: string) {
	const cwd = join(root, "repo");
	const session = task === "writer" ? "writer" : "bench";
	const context = executionContext(cwd, session);
	const options = {
		agentDir: join(
			root,
			task === "100000"
				? "small"
				: task === "writer" || task === "pressure"
					? "pressure"
					: "agent",
		),
		maxHeapMiB: 256,
		prepareToolInput: prepareCodeModeToolInput,
	};
	const create = (opts: NotebookClientOptions) =>
		kind === "ts"
			? new TsNotebookClient(opts)
			: new PsychoscriptNotebookClient(opts);
	async function open(): Promise<CodeModeExecutionClient> {
		const notebook: CodeModeExecutionClient = shared
			? shared(kind, options, create)
			: create(options);
		if (mode === "shared") {
			try {
				await notebook.controlNotebook!(
					{ action: "open", name: session },
					context,
				);
			} catch (error) {
				await notebook.shutdown();
				throw error;
			}
		}
		return notebook;
	}
	const read = "text(String(load('held')).length)";
	const start = performance.now();
	let client = await open();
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
	async function save() {
		if (!client.controlNotebook) throw new Error("Missing notebook controls");
		await client.controlNotebook({ action: "checkpoint" }, context);
	}
	async function checkpoint(cells: number, bindingBytes: number) {
		const beforeBytes = existsSync(options.agentDir)
			? bytes(options.agentDir)
			: 0;
		const t = performance.now();
		await save();
		return {
			cells,
			bindingBytes,
			ms: performance.now() - t,
			beforeBytes,
			agentBytes: bytes(options.agentDir),
		};
	}
	async function seed() {
		await cell(SOURCE);
		const coldMs = performance.now() - start;
		for (let i = 1; i < WARMUP; i++) await cell(SOURCE);
		// Private Psychoscript stores are live-only. Use a durable binding on both engines.
		await cell('let payload = String(load("held"));' + read);
		const small = await checkpoint(WARMUP + 1, 100000);
		return { coldMs, small };
	}
	const readPayload = "text(payload.length)";
	const update =
		'payload = (payload[0] === "x" ? "y" : "x").repeat(1000000);' + readPayload;
	async function reopen(length: number) {
		await client.shutdown();
		const closedBytes = bytes(options.agentDir);
		const freshReopenMs = Number(
			execFileSync(process.execPath, [...args, kind, root, String(length)], {
				encoding: "utf8",
			}),
		);
		if (!(freshReopenMs > 0)) throw new Error("Missing fresh reopen timing");
		const t = performance.now();
		client = await open();
		await cell(readPayload, length);
		return { reopenMs: performance.now() - t, freshReopenMs, closedBytes };
	}
	try {
		if (task === "writer") {
			let stop = false;
			process.on("message", () => {
				stop = true;
			});
			process.on("disconnect", () => {
				stop = true;
			});
			await cell('let payload = "x".repeat(1000000);' + readPayload, 1000000);
			await save();
			process.send!("ready");
			let saves = 0;
			while (!stop) {
				await cell(update, 1000000);
				await save();
				saves++;
			}
			if (process.connected) process.send!(saves);
			if (process.connected) process.disconnect?.();
			return;
		}
		if (task === "pressure") {
			await seed();
			console.log(JSON.stringify(await withWriter(kind, root, cell)));
			return;
		}
		if (task !== undefined) {
			await cell(readPayload, Number(task));
			console.log(performance.now() - start);
			return;
		}
		const { coldMs, small } = await seed();
		const idle = await warm(cell);
		const afterWarmBytes = bytes(options.agentDir);
		// Avoid an extra 100k of saved store data for named vs private Psychoscript.
		await cell(
			'store("held", "");payload="y".repeat(1000000);' + readPayload,
			1000000,
		);
		const large = await checkpoint(WARMUP + CALLS + 2, 1000000);
		const largeReopen = await reopen(1000000);
		const growth = [];
		for (let i = 1; i <= 24; i++) {
			await cell(update, 1000000);
			await save();
			if (i % 8 === 0)
				growth.push({ extraSaves: i, agentBytes: bytes(options.agentDir) });
		}
		await client.shutdown();
		const retainedBytes = bytes(options.agentDir);
		// Repeat the short history separately so the warm run keeps its original session.
		options.agentDir = join(root, "small");
		client = await open();
		await seed();
		const smallReopen = await reopen(100000);
		const concurrent = JSON.parse(
			execFileSync(process.execPath, [...args, kind, root, "pressure"], {
				encoding: "utf8",
			}),
		);
		console.log(
			JSON.stringify({
				mode,
				kind,
				coldMs,
				small: { ...small, ...smallReopen },
				...idle,
				afterWarmBytes,
				growth,
				retainedBytes,
				concurrent,
				peakHostMiB: process.resourceUsage().maxRSS / 1024,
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
	if (existing) await trial(kind, existing, process.argv[5]);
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
