#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import {
	existsSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { listWorkspaceDirs } from "./workspace-dirs.mjs";
import { bundleExcludedPackages } from "./aggregate-package-policy.mjs";
import { promotePendingChangesets } from "./pending-changesets.mjs";
import { labels, parseNote, renderNote } from "./release-note-groups.mjs";

const root = process.cwd();
const changesetDir = join(root, ".changeset");
const aggregateNames = new Set([
	"@howaboua/pi-stuff",
	"@howaboua/pi-extensions",
	"@howaboua/pi-skills",
]);
const generatedFiles = [
	"aggregate-bundles.md",
	"aggregate-stuff.md",
	"aggregate-extensions.md",
	"aggregate-skills.md",
];
function readJson(path) {
	return JSON.parse(readFileSync(path, "utf8"));
}

function git(...args) {
	return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}

function previousBundle(dir, path, version) {
	const paths = [path, `packages/pi-${dir}/package.json`];
	// A move can look like another version introduction. Use the first one
	// across both layouts so pending removals survive until versioning.
	const base =
		process.env.AGGREGATE_BASE ||
		git(
			"log",
			"--first-parent",
			"--reverse",
			"--format=%H",
			"-S",
			`"version": ${JSON.stringify(version)}`,
			"HEAD",
			"--",
			...paths,
		).split("\n")[0];
	if (!base) throw new Error(`Cannot find the version commit for ${path}`);
	const manifest = git("ls-tree", "--name-only", base, "--", ...paths);
	if (!manifest) throw new Error(`Cannot find ${path} at ${base}`);
	return JSON.parse(git("show", `${base}:${manifest}`));
}

function removedBundledPackageChanges(publishedNames) {
	return [
		["extensions", "extension"],
		["skills", "skill"],
	].flatMap(([dir, kind]) => {
		const path = `pi/bundles/${dir}/package.json`;
		const current = readJson(join(root, path));
		const previous = previousBundle(dir, path, current.version);
		return Object.keys(previous.dependencies ?? {})
			.filter(
				(name) =>
					!publishedNames.has(name) || !(name in (current.dependencies ?? {})),
			)
			.map((name) => ({
				name,
				body: publishedNames.has(name)
					? `**BREAKING**\n\n- No longer in this bundle. Install it with \`pi install npm:${name}\` to keep it.`
					: `**BREAKING**\n\n- This ${kind} is retired and no longer in the bundle.`,
				kind,
			}));
	});
}

function parseChangeset(text) {
	const match = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
	if (!match) return { packages: [], body: "" };
	const packages = [
		...match[1].matchAll(/^["']?([^'":\n]+)["']?:\s*(patch|minor|major)$/gm),
	].map((m) => m[1].trim());
	return { packages, body: match[2].trim() };
}

const indent = (text) =>
	text
		.split("\n")
		.map((line) => (line ? `  ${line}` : ""))
		.join("\n");

/** Every package's breaking changes first, then what's new, then fixes. */
function bundledNote(includedChanges) {
	const notes = includedChanges.map(({ name, body }) => ({
		name,
		...parseNote(body),
	}));
	const groups = Object.fromEntries(
		labels.map((label) => [
			label,
			notes
				.filter(({ groups }) => groups[label].length > 0)
				.map(({ name, groups }) =>
					groups[label].length === 1
						? `**${name}**: ${groups[label][0]}`
						: `**${name}**:\n${indent(groups[label].map((item) => `- ${item}`).join("\n"))}`,
				),
		]),
	);
	const other = notes
		.filter(({ other }) => other)
		.map(({ name, other }) => `- **${name}**:\n\n${indent(other)}`)
		.join("\n");
	return renderNote({ groups, other });
}

function writeAggregateChangeset(filename, packages, includedChanges) {
	const frontmatter = packages.map((name) => `"${name}": patch`).join("\n");
	const content = `---\n${frontmatter}\n---\n\n${bundledNote(includedChanges)}\n`;
	writeFileSync(join(changesetDir, filename), content);
	console.log(`Wrote ${filename} for ${packages.join(", ")}.`);
}

if (!existsSync(changesetDir)) process.exit(0);

for (const file of generatedFiles) {
	const path = join(changesetDir, file);
	if (existsSync(path)) rmSync(path);
}

// Bootstrap lets package removals trigger versioning. In CI, merge pending notes
// inside version-packages, after the Changesets action resets tracked files.
if (!process.argv.includes("--bootstrap")) promotePendingChangesets(root);

const changesByPackage = new Map();
for (const file of readdirSync(changesetDir).sort()) {
	if (
		!file.endsWith(".md") ||
		file === "README.md" ||
		generatedFiles.includes(file)
	)
		continue;
	const text = readFileSync(join(changesetDir, file), "utf8");
	const changeset = parseChangeset(text);
	for (const pkg of changeset.packages) {
		const bodies = changesByPackage.get(pkg) ?? [];
		if (!bodies.includes(changeset.body)) bodies.push(changeset.body);
		changesByPackage.set(pkg, bodies);
	}
}

const packages = listWorkspaceDirs(root).map((dir) =>
	readJson(join(root, dir, "package.json")),
);

const removedBundledPackages = removedBundledPackageChanges(
	new Set(
		packages.filter((pkg) => pkg.private !== true).map((pkg) => pkg.name),
	),
);
const changedExtensions = removedBundledPackages.filter(
	({ kind }) => kind === "extension",
);
const changedSkills = removedBundledPackages.filter(
	({ kind }) => kind === "skill",
);

for (const pkg of packages) {
	if (
		pkg.private === true ||
		!changesByPackage.has(pkg.name) ||
		aggregateNames.has(pkg.name) ||
		bundleExcludedPackages.has(pkg.name)
	)
		continue;
	const hasExtensions =
		Array.isArray(pkg.pi?.extensions) && pkg.pi.extensions.length > 0;
	const hasSkills = Array.isArray(pkg.pi?.skills) && pkg.pi.skills.length > 0;
	for (const body of changesByPackage.get(pkg.name) ?? []) {
		const entry = { name: pkg.name, body };
		if (hasExtensions) changedExtensions.push(entry);
		if (hasSkills) changedSkills.push(entry);
	}
}

const changedStuff = [...changedExtensions, ...changedSkills];
let wrote = false;
if (changedStuff.length > 0 && !changesByPackage.has("@howaboua/pi-stuff")) {
	writeAggregateChangeset(
		"aggregate-stuff.md",
		["@howaboua/pi-stuff"],
		changedStuff,
	);
	wrote = true;
}
if (
	changedExtensions.length > 0 &&
	!changesByPackage.has("@howaboua/pi-extensions")
) {
	writeAggregateChangeset(
		"aggregate-extensions.md",
		["@howaboua/pi-extensions"],
		changedExtensions,
	);
	wrote = true;
}
if (changedSkills.length > 0 && !changesByPackage.has("@howaboua/pi-skills")) {
	writeAggregateChangeset(
		"aggregate-skills.md",
		["@howaboua/pi-skills"],
		changedSkills,
	);
	wrote = true;
}

if (!wrote) console.log("No aggregate package changeset needed.");
