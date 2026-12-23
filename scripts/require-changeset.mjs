#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { changedBase } from "./changed-base.mjs";
import { noteProblem } from "./release-note-groups.mjs";
import { listChangedWorkspaceDirs } from "./workspace-dirs.mjs";
import { aggregateDirs } from "./aggregate-package-policy.mjs";

const root = process.cwd();
const base = process.env.CHANGED_BASE || process.argv[2] || changedBase();
const diff = spawnSync(
	"git",
	["diff", "--name-only", "--no-renames", "-z", `${base}...HEAD`],
	{
		cwd: root,
		encoding: "utf8",
		...(process.env.CHANGED_GIT_DIR
			? {
					env: {
						...process.env,
						GIT_DIR: process.env.CHANGED_GIT_DIR,
						GIT_WORK_TREE: root,
					},
				}
			: {}),
	},
);
if (diff.status !== 0) {
	if (process.env.CHANGED_GIT_DIR) {
		process.stderr.write(
			diff.stderr || "Could not compare candidate Git metadata.\n",
		);
		process.exit(diff.status ?? 1);
	}
	process.exit(0);
}

const files = diff.stdout.split("\0").filter(Boolean);
const isNote = (file) =>
	/^\.(?:changeset|changesets-pending)\/(?!README\.md$|aggregate-)[^/]+\.md$/.test(
		file,
	) && existsSync(join(root, file));
const unlabelled = files.filter(isNote).flatMap((file) => {
	const text = readFileSync(join(root, file), "utf8");
	const problem = noteProblem(text.replace(/^---\n[\s\S]*?\n---\n/, ""));
	return problem ? [`${file} ${problem}.`] : [];
});
if (unlabelled.length > 0) {
	console.error(unlabelled.join("\n"));
	console.error(
		"Put every bullet under **BREAKING**, **FEATURES** or **FIXES**. BREAKING is about people's settings and habits, not only code.",
	);
	process.exit(1);
}
const packageChanged = listChangedWorkspaceDirs(
	root,
	// Documentation needs no release note. Skills are Markdown too, and do.
	files.filter(
		(file) =>
			!/\/(?:CHANGELOG|README|AGENTS)\.md$/.test(file) &&
			!/^(?:pi|roam|mcp)\/.*\/docs\/.*\.md$/.test(file),
	),
).some((dir) => {
	if (aggregateDirs.has(dir)) return false;
	const manifest = join(root, dir, "package.json");
	return JSON.parse(readFileSync(manifest, "utf8")).private !== true;
});
if (!packageChanged) process.exit(0);

const hasChangeset = files.some(
	(file) =>
		/^\.(?:changeset|changesets-pending)\/(?!README\.md$|aggregate-bundles\.md$)[^/]+\.md$/.test(
			file,
		) && existsSync(join(root, file)),
);
if (hasChangeset) process.exit(0);

console.error(
	"Package files changed, but no active or pending changeset was added or updated in this diff.",
);
console.error(
	'Run: bun changeset -- --fix "What changes for the person using it." (or --feature, --breaking)',
);
console.error(
	"If this is intentionally unreleased, bypass with: SKIP_CHANGESET_CHECK=1 git push",
);
process.exit(1);
