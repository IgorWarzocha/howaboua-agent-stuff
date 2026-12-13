#!/usr/bin/env node
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { listWorkspaceDirs } from "./workspace-dirs.mjs";
import { preparePublishDirectory } from "./prepare-publish-directory.mjs";

const root = process.cwd();
const args = process.argv.slice(2);
const dryRun = args.length === 1 && args[0] === "--dry-run";
if (args.length && !dryRun)
	throw new Error("Usage: bun run release [--dry-run]");

function run(command, args, options = {}) {
	const result = spawnSync(command, args, { stdio: "inherit", ...options });
	if (result.error) throw result.error;
	if (result.status !== 0)
		throw new Error(
			`${command} ${args[0]} failed (${result.signal ?? result.status})`,
		);
}

const staging = mkdtempSync(join(tmpdir(), "pi-stuff-release-"));
try {
	const planFile = join(staging, "plan.json");
	run("changeset", ["publish-plan", "--output", planFile]);
	const { version, plan } = JSON.parse(readFileSync(planFile, "utf8"));
	if (version !== 1 || !Array.isArray(plan))
		throw new Error("Unsupported Changesets publish plan");
	const packages = new Map(
		listWorkspaceDirs(root).map((dir) => {
			const cwd = join(root, dir);
			const pkg = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
			return [pkg.name, { pkg, cwd, dir }];
		}),
	);

	// Changesets resolves pack inputs by workspace name. Keep the checkout intact.
	copyFileSync("package.json", join(staging, "package.json"));
	// Workspace discovery requires the package manager's lockfile.
	copyFileSync("bun.lock", join(staging, "bun.lock"));
	mkdirSync(join(staging, ".changeset"));
	copyFileSync(
		".changeset/config.json",
		join(staging, ".changeset/config.json"),
	);

	// Run all npm publish hooks serially. Workspace checks read other packages' dist.
	for (const release of plan.flat()) {
		if (release.kind === "tag-only") continue;
		const target = packages.get(release.name);
		if (
			release.kind !== "publish" ||
			!target ||
			target.pkg.private ||
			target.pkg.version !== release.version
		)
			throw new Error(
				`Unknown release target: ${release.name}@${release.version}`,
			);
		const { pkg, cwd, dir } = target;
		const output = join(staging, dir);
		mkdirSync(dirname(output), { recursive: true });
		await preparePublishDirectory(cwd, pkg, release, output);
	}

	// Freeze the prepared outputs. No build or package checks during parallel uploads.
	const packDir = join(staging, "packed");
	run(
		"changeset",
		["pack", "--from-publish-plan", planFile, "--out-dir", packDir],
		{
			cwd: staging,
			env: { ...process.env, npm_config_ignore_scripts: "true" },
		},
	);
	if (!dryRun) run("changeset", ["publish", "--from-pack-dir", packDir]);
} finally {
	rmSync(staging, { recursive: true, force: true });
}
