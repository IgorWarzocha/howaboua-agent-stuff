#!/usr/bin/env node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { changedBase } from "./changed-base.mjs";
import {
	indexWorkspaces,
	listWorkspaceDirs,
	orderByDependencyDepth,
} from "./workspace-dirs.mjs";
import {
	resolveConcurrency,
	runBuffered,
	runPool,
} from "./workspace-runner.mjs";

const root = process.cwd();
const base = process.env.CHANGED_BASE || process.argv[2] || changedBase();
for (const args of [["run", "lint:root"], ["guide/build.mjs"]]) {
	const check = spawnSync("bun", args, { stdio: "inherit" });
	if (check.status !== 0) process.exit(check.status ?? 1);
}
function changedWorkspaces() {
	const result = spawnSync(
		"bun",
		["run", "scripts/changed-workspaces.mjs", base],
		{ encoding: "utf8" },
	);
	if (result.status !== 0) {
		console.error(
			result.stderr || result.error || "Workspace discovery failed.",
		);
		process.exit(result.status ?? 1);
	}
	return JSON.parse(result.stdout);
}
const all = process.argv[2] === "--all";
const packages = all ? listWorkspaceDirs(root) : changedWorkspaces();
if (packages.length === 0) {
	console.log("No changed workspace packages.");
	process.exit(0);
}

const workspaceIndex = indexWorkspaces(root);
const { allWorkspaces, internalDeps } = workspaceIndex;

// Build every changed package and any workspace dependency needed by changed extensions
// in topological order first so parallel checks never race on shared dist/ outputs.
const buildTargets = new Set();
const visitedDeps = new Set();
const collectBuildDeps = (dir) => {
	if (visitedDeps.has(dir)) return;
	visitedDeps.add(dir);
	const entry = allWorkspaces.get(dir);
	if (!entry) return;
	for (const depDir of internalDeps(entry.pkg)) {
		const dep = allWorkspaces.get(depDir);
		if (dep?.pkg.scripts?.build) buildTargets.add(depDir);
		collectBuildDeps(depDir);
	}
};
for (const dir of packages) {
	const entry = allWorkspaces.get(dir);
	if (!entry) continue;
	if (entry.pkg.scripts?.build) buildTargets.add(dir);
	collectBuildDeps(dir);
}

const concurrency = resolveConcurrency(process.env.CHECK_CONCURRENCY);
let failed = false;
const failedBuilds = new Set();

const transitiveBuildDeps = new Map();
for (const dir of buildTargets) {
	const deps = new Set();
	const visited = new Set([dir]);
	const stack = [dir];
	while (stack.length > 0) {
		const current = stack.pop();
		const entry = allWorkspaces.get(current);
		if (!entry) continue;
		for (const depDir of internalDeps(entry.pkg)) {
			if (visited.has(depDir)) continue;
			visited.add(depDir);
			if (buildTargets.has(depDir)) deps.add(depDir);
			stack.push(depDir);
		}
	}
	transitiveBuildDeps.set(dir, deps);
}

const remainingBuilds = new Set(buildTargets);
while (remainingBuilds.size > 0) {
	const ready = [...remainingBuilds].filter((dir) => {
		for (const depDir of transitiveBuildDeps.get(dir) ?? []) {
			if (remainingBuilds.has(depDir)) return false;
		}
		return true;
	});
	// Break any unexpected cycle deterministically rather than spinning forever.
	const batch = ready.length > 0 ? ready : [[...remainingBuilds][0]];
	for (const dir of batch) remainingBuilds.delete(dir);
	await runPool(batch, concurrency, async (dir) => {
		const { cwd, pkg } = allWorkspaces.get(dir);
		const result = await runBuffered("bun", ["run", "build"], cwd);
		process.stdout.write(`\n==> ${pkg.name}: build\n${result.output}`);
		if (result.status !== 0) {
			failed = true;
			failedBuilds.add(dir);
		}
	});
}

const orderedPackages = orderByDependencyDepth(packages, workspaceIndex);
const needsArtifactVerification = orderedPackages.some((dir) => {
	const entry = allWorkspaces.get(dir);
	if (!entry) return false;
	const { pkg } = entry;
	return (
		(!pkg.private || pkg.scripts?.build) &&
		Array.isArray(pkg.pi?.extensions) &&
		!failedBuilds.has(dir)
	);
});
const artifactCacheDir = needsArtifactVerification
	? mkdtempSync(join(tmpdir(), "pi-extension-artifact-cache-"))
	: null;
const cleanupArtifactCache = () => {
	if (artifactCacheDir) {
		rmSync(artifactCacheDir, { recursive: true, force: true });
	}
};
const onSigint = () => {
	cleanupArtifactCache();
	process.exit(130);
};
const onSigterm = () => {
	cleanupArtifactCache();
	process.exit(143);
};
if (artifactCacheDir) {
	process.once("SIGINT", onSigint);
	process.once("SIGTERM", onSigterm);
}

try {
	await runPool(orderedPackages, concurrency, async (dir) => {
		const entry = allWorkspaces.get(dir);
		if (!entry) return;
		const { cwd, pkg } = entry;
		let output = "";
		let checkPassed = false;
		if (pkg.scripts?.check) {
			output += `\n==> ${pkg.name}: check\n`;
			const result = await runBuffered("bun", ["run", "check"], cwd);
			output += result.output;
			if (result.status !== 0) failed = true;
			else checkPassed = true;
		}
		// Extensions with TypeScript entries compile during artifact staging.
		if (
			(!pkg.private || pkg.scripts?.build) &&
			Array.isArray(pkg.pi?.extensions) &&
			!failedBuilds.has(dir)
		) {
			output += `\n==> ${pkg.name}: extension artifact\n`;
			const verifyArgs = [
				"scripts/verify-pi-extension-artifact.mjs",
				"--no-build",
			];
			if (artifactCacheDir) {
				verifyArgs.push("--artifact-cache", artifactCacheDir);
			}
			if (checkPassed) {
				verifyArgs.push("--no-check");
			}
			verifyArgs.push(dir);
			const result = await runBuffered("node", verifyArgs, root);
			output += result.output;
			if (result.status !== 0) failed = true;
		}
		if (output) process.stdout.write(output);
	});
} finally {
	if (artifactCacheDir) {
		process.off("SIGINT", onSigint);
		process.off("SIGTERM", onSigterm);
	}
	cleanupArtifactCache();
}

console.log("\n==> knip");
const knip = spawnSync("bun", ["run", "knip"], { stdio: "inherit" });
if (knip.status !== 0) failed = true;
process.exit(failed ? 1 : 0);
