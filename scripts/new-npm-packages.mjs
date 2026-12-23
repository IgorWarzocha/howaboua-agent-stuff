#!/usr/bin/env node
// The two steps npm wants from a person before the Release workflow can publish
// a new package. Without an argument it only shows what is missing.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { listWorkspaceDirs } from "./workspace-dirs.mjs";

const [step, ...rest] = process.argv.slice(2);
const dryRun = rest[0] === "--dry-run";
if (
	(step && !["publish", "trust"].includes(step)) ||
	rest.length > (dryRun ? 1 : 0)
) {
	console.error(
		"Usage: node scripts/new-npm-packages.mjs [publish|trust] [--dry-run]",
	);
	process.exit(2);
}

const npm = (args, options = {}) =>
	spawnSync("npm", args, {
		encoding: "utf8",
		shell: process.platform === "win32",
		...options,
	});

/** Who published the latest version. Undefined: the package isn't on npm. */
function publisher(name) {
	const view = npm(["view", name, "_npmUser", "--json"]);
	if (view.status === 0) return String(JSON.parse(view.stdout || '""'));
	if (/\bE404\b/.test(view.stdout + view.stderr)) return undefined;
	throw new Error(`Could not look up ${name} on npm:\n${view.stderr}`);
}

/** Trust npm still lists but dropped, because nothing was published with it in time. */
const unusedTrust = (name) => {
	const { stdout } = npm(["trust", "list", name, "--json"]);
	return [...stdout.matchAll(/^\{[\s\S]*?^\}/gm)]
		.map(([entry]) => JSON.parse(entry))
		.filter(({ file }) => file === "release.yml")
		.map(({ id }) => id);
};

const packages = listWorkspaceDirs(process.cwd())
	.map((dir) => JSON.parse(readFileSync(join(dir, "package.json"), "utf8")))
	.filter((pkg) => pkg.name && !pkg.private)
	.map((pkg) => ({ pkg, by: publisher(pkg.name) }));
const missing = packages.filter(({ by }) => by === undefined);
// The Release workflow signs in as GitHub Actions, so anyone else means by hand.
const untrusted = packages.filter(
	({ by }) => by !== undefined && !by.startsWith("GitHub Actions"),
);
const list = (entries) =>
	entries.map(({ pkg }) => "  " + pkg.name).join("\n") || "  none";

if (!step) {
	console.log(`Not on npm yet (publish):\n${list(missing)}\n`);
	console.log(
		`On npm, never published by the Release workflow (trust):\n${list(untrusted)}`,
	);
	process.exit(0);
}
if (!dryRun && npm(["whoami"]).status !== 0) {
	console.error("Sign in first: npm login");
	process.exit(1);
}

const failed = [];
async function each(entries, run) {
	for (const [index, entry] of entries.entries()) {
		console.log(`\n[${index + 1}/${entries.length}] ${entry.pkg.name}`);
		if (run(entry.pkg) !== 0) failed.push(entry.pkg.name);
		// npm asks bulk scripts to leave a gap.
		await pause(2_000);
	}
}

if (step === "publish")
	await each(missing, (pkg) => {
		const dir = mkdtempSync(join(tmpdir(), "npm-placeholder-"));
		try {
			const { name, description, license, repository, homepage } = pkg;
			writeFileSync(
				join(dir, "package.json"),
				JSON.stringify(
					{
						name,
						version: "0.0.0",
						description,
						license,
						repository,
						homepage,
					},
					null,
					2,
				),
			);
			writeFileSync(
				join(dir, "README.md"),
				`# ${name}\n\nThis version only reserves the name. The first release follows.\n`,
			);
			return npm(
				["publish", "--access", "public", ...(dryRun ? ["--dry-run"] : [])],
				{ cwd: dir, stdio: "inherit" },
			).status;
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
else
	await each(untrusted, (pkg) => {
		for (const id of dryRun ? [] : unusedTrust(pkg.name))
			npm(["trust", "revoke", pkg.name, "--id", id], { stdio: "inherit" });
		return npm(
			[
				"trust",
				"github",
				pkg.name,
				"--repo",
				"IgorWarzocha/howaboua-agent-stuff",
				"--file",
				"release.yml",
				"--env",
				"npm-release",
				"--allow-publish",
				"--yes",
				...(dryRun ? ["--dry-run"] : []),
			],
			{ stdio: "inherit" },
		).status;
	});

if (failed.length) {
	console.error(`\nFailed:\n${failed.map((name) => "  " + name).join("\n")}`);
	process.exit(1);
}
console.log("\nDone.");
