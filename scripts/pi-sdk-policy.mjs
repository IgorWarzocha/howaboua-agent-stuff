import { execFileSync } from "node:child_process";
import { globSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { listWorkspaceDirs } from "./workspace-dirs.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const readManifest = (path) => JSON.parse(readFileSync(path, "utf8"));
const sdkPrefix = "@earendil-works/pi-";
const codingAgent = sdkPrefix + "coding-agent";
const roam = sdkPrefix + "roam";
const sdkVersions = readManifest(join(root, "package.json")).devDependencies;

function sdkVersion(name) {
	const version = sdkVersions[name];
	if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version))
		throw new Error(
			`Pin ${name} to a released version in the root package.json.`,
		);
	return version;
}

function peerRange(name) {
	return (name === roam ? "^" : ">=") + sdkVersion(name);
}

export function piPeerDependencies(peers = {}) {
	return Object.fromEntries(
		Object.entries(peers).map(([name, range]) => [
			name,
			name.startsWith(sdkPrefix) ? peerRange(name) : range,
		]),
	);
}

function syncPackageSdks(write) {
	const mismatches = [];
	const examples = globSync("pi/extensions/*/examples/*/package.json", {
		cwd: root,
	});
	for (const dir of [...listWorkspaceDirs(root), ...examples.map(dirname)]) {
		const path = join(root, dir, "package.json");
		const pkg = readManifest(path);
		let changed = false;
		for (const field of [
			"dependencies",
			"devDependencies",
			"optionalDependencies",
			"peerDependencies",
		]) {
			for (const [name, current] of Object.entries(pkg[field] ?? {})) {
				if (!name.startsWith(sdkPrefix)) continue;
				const expected =
					field === "peerDependencies" ? peerRange(name) : sdkVersion(name);
				if (current === expected) continue;
				changed = true;
				pkg[field][name] = expected;
				mismatches.push(`${dir} ${field}: ${name} ${current} → ${expected}`);
			}
		}
		if (changed && write)
			writeFileSync(path, JSON.stringify(pkg, null, 2) + "\n");
	}
	if (mismatches.length && !write)
		throw new Error(
			`Pi SDK manifests are out of sync. Run bun run pi:sdk:sync.\n${mismatches.join("\n")}`,
		);
	if (mismatches.length) console.log(mismatches.join("\n"));
}

if (import.meta.main) {
	const [option, ...rest] = process.argv.slice(2);
	if (rest.length || (option && option !== "--write" && option !== "--latest"))
		throw new Error(
			"Usage: node scripts/pi-sdk-policy.mjs [--write | --latest]",
		);
	syncPackageSdks(option === "--write");
	if (option === "--latest") {
		for (const name of Object.keys(sdkVersions).filter((key) =>
			key.startsWith(sdkPrefix),
		)) {
			const pinned = sdkVersion(name);
			const latest = JSON.parse(
				execFileSync("npm", ["view", `${name}@latest`, "version", "--json"], {
					encoding: "utf8",
				}),
			);
			if (pinned !== latest)
				throw new Error(
					`Release requires ${name}@${latest}; the root pins ${pinned}. Update the root Pi SDK pins, run bun run pi:sdk:sync, then refresh bun.lock.`,
				);
		}
	}
	console.log(
		`Pi SDK manifests match the root pins (Pi ${sdkVersion(codingAgent)}, Roam ${sdkVersion(roam)}).`,
	);
}
