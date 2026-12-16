#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { indexWorkspaces, orderByDependencyDepth } from "./workspace-dirs.mjs";
import {
	resolveConcurrency,
	runBuffered,
	runPool,
} from "./workspace-runner.mjs";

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

const workspaceIndex = indexWorkspaces(process.cwd());
const { allWorkspaces } = workspaceIndex;
const matching = [...allWorkspaces.values()].filter(
	({ pkg }) => pkg.scripts?.[script],
);
const concurrency = resolveConcurrency(process.env.WORKSPACES_CONCURRENCY);
const serial =
	process.env.WORKSPACES_SERIAL === "1" ||
	SERIAL_SCRIPTS.has(script) ||
	concurrency === 1;

let failed = false;
if (serial) {
	const ordered = SERIAL_SCRIPTS.has(script)
		? orderByDependencyDepth(
				matching.map(({ dir }) => dir),
				workspaceIndex,
			).map((dir) => allWorkspaces.get(dir))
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
