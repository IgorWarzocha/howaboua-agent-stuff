// After npm publication, run bun guide/releases.mjs --refresh and commit the snapshot.
// Builds only read it. A workspace version isn't evidence of publication.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { indexWorkspaces } from "../scripts/workspace-dirs.mjs";
import { runPool } from "../scripts/workspace-runner.mjs";
import catalog from "./catalog.json";

const root = resolve(import.meta.dir, "..");
const { allWorkspaces } = indexWorkspaces(root);
const sources = new Set(allWorkspaces.keys());
for (const parent of ["apps", "cursor/plugins"]) {
	for (const entry of readdirSync(resolve(root, parent), {
		withFileTypes: true,
	})) {
		if (entry.isDirectory() && !entry.name.startsWith("."))
			sources.add(parent + "/" + entry.name);
	}
}
for (const { title, paths } of catalog) {
	if (!paths.length) throw new Error("Missing guide source for " + title);
	for (const path of paths) {
		if (!sources.delete(path))
			throw new Error("Duplicate or unknown guide source: " + path);
	}
}
if (sources.size)
	throw new Error(
		"Missing from guide/catalog.json: " + [...sources].join(", "),
	);

const packages = [...allWorkspaces.values()]
	.filter(({ pkg }) => !pkg.private)
	.map(({ pkg }) => pkg.name)
	.sort();
const file = resolve(import.meta.dir, "npm-latest.json");
const refresh = import.meta.main && process.argv[2] === "--refresh";
const snapshot = refresh
	? { checkedOn: new Date().toISOString().slice(0, 10), versions: {} }
	: JSON.parse(readFileSync(file, "utf8"));
export const { checkedOn } = snapshot;
const { versions } = snapshot;
if (!/^\d{4}-\d{2}-\d{2}$/.test(checkedOn))
	throw new Error(
		"Invalid guide snapshot date. Run bun guide/releases.mjs --refresh",
	);

if (refresh) {
	await runPool(packages, 6, async (name) => {
		const url =
			"https://registry.npmjs.org/" + name.replace("/", "%2f") + "/latest";
		const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
		if (response.status === 404) {
			console.log(name + ": not on npm (404)");
			versions[name] = null;
			return;
		}
		if (!response.ok)
			throw new Error(name + ": npm returned " + response.status);
		const manifest = await response.json();
		if (manifest.name !== name || typeof manifest.version !== "string")
			throw new Error("Unexpected npm response for " + name);
		// The first manual publish only reserves the name.
		versions[name] = manifest.version === "0.0.0" ? null : manifest.version;
	});
}

for (const name of packages) {
	const version = versions[name];
	if (
		version !== null &&
		(typeof version !== "string" ||
			!/^\d+\.\d+\.\d+$/.test(version) ||
			version === "0.0.0")
	)
		throw new Error(
			"Missing or invalid npm version for " +
				name +
				". Run bun guide/releases.mjs --refresh",
		);
}
if (Object.keys(versions).length !== packages.length)
	throw new Error("Stale npm packages. Run bun guide/releases.mjs --refresh");
if (refresh)
	writeFileSync(
		file,
		JSON.stringify(snapshot, ["checkedOn", "versions", ...packages], "\t") +
			"\n",
	);

export function published(path) {
	const pkg = allWorkspaces.get(path)?.pkg;
	return pkg && !pkg.private ? versions[pkg.name] : null;
}
