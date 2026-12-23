#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { listWorkspaceDirs } from "./workspace-dirs.mjs";
import { aggregateDirs } from "./aggregate-package-policy.mjs";
import { syncRoamVersion } from "./sync-roam-version.mjs";

const root = process.cwd();
const packageDirs = listWorkspaceDirs(root);

function removeDependencyBlocks(markdown, dependencyOnlyCopy) {
	return markdown
		.split(/(?=^## )/m)
		.map((section) => {
			if (!section.startsWith("## ")) return section;
			let found = false;
			const withoutDependencies = section.replace(
				/^- Updated dependencies[^\n]*:\n(?: {2,}- [^\n]+\n?)+/gm,
				() => {
					found = true;
					return "";
				},
			);
			if (!found) return section;
			const releaseCopy = withoutDependencies
				.replace(/^##[^\n]*\n?/, "")
				.replace(/^###[^\n]*\n?/gm, "")
				.trim();
			if (releaseCopy.length > 0)
				return withoutDependencies.replace(/\n{3,}/g, "\n\n");
			const heading = section.match(/^##[^\n]*/)?.[0];
			return heading ? `${heading}\n\n- ${dependencyOnlyCopy}\n` : section;
		})
		.join("");
}

for (const dir of packageDirs) {
	const packageDir = join(root, dir);
	const roam = dir.startsWith("roam/plugins/");
	if (roam) {
		const { version } = JSON.parse(
			readFileSync(join(packageDir, "package.json"), "utf8"),
		);
		await syncRoamVersion(packageDir, version);
	}
	const changelogPath = join(packageDir, "CHANGELOG.md");
	if (!existsSync(changelogPath)) continue;
	const before = readFileSync(changelogPath, "utf8");
	// The Roam Plugins page looks up release notes by bracketed version.
	const headings = roam
		? before.replace(/^## (\d+\.\d+\.\d+)$/gm, "## [$1]")
		: before;
	const headingsPolished = headings
		// Notes carry their own BREAKING, FEATURES and FIXES labels.
		.replace(/^### (?:Major|Minor|Patch) Changes\s*\n/gm, "");
	const after = removeDependencyBlocks(
		headingsPolished,
		aggregateDirs.has(dir)
			? "Updated bundled packages."
			: "Updated package dependencies.",
	);
	if (after !== before) {
		writeFileSync(changelogPath, after);
		const result = spawnSync(
			join(root, "node_modules", ".bin", "oxfmt"),
			["--write", "CHANGELOG.md"],
			{
				cwd: packageDir,
				stdio: "inherit",
			},
		);
		if (result.error) throw result.error;
		if (result.status !== 0) process.exit(result.status ?? 1);
	}
}

console.log("Polished package changelog headings.");
