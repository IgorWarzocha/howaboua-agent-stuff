#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { listWorkspaceDirs } from "./workspace-dirs.mjs";

const script = process.argv[2];
if (!script) {
	console.error("Usage: bun run scripts/workspaces.mjs <script>");
	process.exit(1);
}
const extraArgs = process.argv.slice(3);

// Scripts that mutate dist/ or run repo-wide generators (e.g. aggregate:sync,
// build-codex-pack.mjs) need topological sequential execution to avoid races.
const SERIAL_SCRIPTS = new Set([
	"build",
	"prepare",
	"prepack",
	"pack:dry",
	"prepublishOnly",
]);

function resolveConcurrency() {
	const raw = process.env.WORKSPACES_CONCURRENCY?.trim();
	if (raw && /^\d+$/.test(raw)) {
		const parsed = Number.parseInt(raw, 10);
		if (parsed >= 1) return parsed;
	}
	return Math.min(8, Math.max(1, availableParallelism()));
}

function runBuffered(command, args, cwd) {
	return new Promise((resolve) => {
		const chunks = [];
		const child = spawn(command, args, {
			cwd,
			env: process.env,
			stdio: ["ignore", "pipe", "pipe"],
		});
		child.stdout.on("data", (chunk) => chunks.push(chunk));
		child.stderr.on("data", (chunk) => chunks.push(chunk));
		child.on("error", (error) => {
			chunks.push(Buffer.from(`${error.message}\n`));
			resolve({ status: 1, output: Buffer.concat(chunks).toString("utf8") });
		});
		child.on("close", (code, signal) => {
			resolve({
				status: code ?? (signal ? 1 : 0),
				output: Buffer.concat(chunks).toString("utf8"),
			});
		});
	});
}

async function runPool(items, concurrency, worker) {
	let cursor = 0;
	const runners = Array.from(
		{ length: Math.min(concurrency, items.length) },
		async () => {
			while (cursor < items.length) {
				const item = items[cursor++];
				await worker(item);
			}
		},
	);
	await Promise.all(runners);
}

const root = process.cwd();
const allWorkspaces = new Map();
const workspaceByName = new Map();
for (const dir of listWorkspaceDirs(root)) {
	const cwd = join(root, dir);
	const pkg = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
	const entry = { dir, cwd, pkg };
	allWorkspaces.set(dir, entry);
	if (typeof pkg.name === "string") workspaceByName.set(pkg.name, entry);
}

function internalDeps(pkg) {
	const deps = new Set();
	for (const name of [
		...Object.keys(pkg.dependencies ?? {}),
		...Object.keys(pkg.devDependencies ?? {}),
		...Object.keys(pkg.peerDependencies ?? {}),
	]) {
		const target = workspaceByName.get(name);
		if (target && target.pkg.name !== pkg.name) deps.add(target.dir);
	}
	return deps;
}

function topologicalOrder(entries) {
	const depthCache = new Map();
	const visiting = new Set();
	const depthOf = (dir) => {
		if (depthCache.has(dir)) return depthCache.get(dir);
		if (visiting.has(dir)) return 0;
		visiting.add(dir);
		const entry = allWorkspaces.get(dir);
		let maxDepDepth = -1;
		if (entry) {
			for (const depDir of internalDeps(entry.pkg)) {
				maxDepDepth = Math.max(maxDepDepth, depthOf(depDir));
			}
		}
		visiting.delete(dir);
		const depth = maxDepDepth + 1;
		depthCache.set(dir, depth);
		return depth;
	};
	return [...entries].sort((a, b) => {
		const diff = depthOf(a.dir) - depthOf(b.dir);
		return diff !== 0 ? diff : a.dir.localeCompare(b.dir);
	});
}

const matching = [...allWorkspaces.values()].filter(
	({ pkg }) => pkg.scripts?.[script],
);
const concurrency = resolveConcurrency();
const serial =
	process.env.WORKSPACES_SERIAL === "1" ||
	SERIAL_SCRIPTS.has(script) ||
	concurrency === 1;

let failed = false;
if (serial) {
	const ordered = SERIAL_SCRIPTS.has(script)
		? topologicalOrder(matching)
		: matching;
	for (const { dir, cwd, pkg } of ordered) {
		console.log(`\n==> ${pkg.name ?? dir}: ${script}`);
		const result = spawnSync("bun", ["run", script, ...extraArgs], {
			cwd,
			stdio: "inherit",
			env: process.env,
		});
		if (result.error || result.status !== 0) failed = true;
	}
} else {
	const results = Array.from({ length: matching.length });
	let nextToFlush = 0;
	const flushReady = () => {
		while (
			nextToFlush < matching.length &&
			results[nextToFlush] !== undefined
		) {
			const { label, output, status } = results[nextToFlush++];
			process.stdout.write(`\n==> ${label}: ${script}\n${output}`);
			if (status !== 0) failed = true;
		}
	};
	await runPool(
		matching.map((entry, index) => ({ ...entry, index })),
		concurrency,
		async ({ dir, cwd, pkg, index }) => {
			const result = await runBuffered(
				"bun",
				["run", script, ...extraArgs],
				cwd,
			);
			results[index] = {
				label: pkg.name ?? dir,
				output: result.output,
				status: result.status,
			};
			flushReady();
		},
	);
}
process.exit(failed ? 1 : 0);
