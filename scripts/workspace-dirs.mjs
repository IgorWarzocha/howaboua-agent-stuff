import { globSync, readFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { pccContracts, sharedSources } from "./shared-sources.mjs";

export function listWorkspaceDirs(root) {
	const { workspaces } = JSON.parse(
		readFileSync(join(root, "package.json"), "utf8"),
	);
	// Git paths and generated repository links use forward slashes.
	// The private Roam workspace runs its plugins' scripts, not a second target.
	return globSync(
		workspaces
			.filter((pattern) => pattern !== "roam")
			.map((pattern) => `${pattern}/package.json`),
		{ cwd: root },
	)
		.map((manifest) => dirname(manifest).split(sep).join("/"))
		.sort();
}

export function listChangedWorkspaceDirs(root, files) {
	const roamChecks = files.some(
		(file) => file.startsWith("roam/") && !file.startsWith("roam/plugins/"),
	);
	const contracts = [...pccContracts]
		.filter(([, file]) =>
			files.includes("roam/plugins/codex-conversion/" + file),
		)
		.map(([name]) => name);
	return listWorkspaceDirs(root).filter((dir) => {
		if (files.some((file) => file.startsWith(dir + "/"))) return true;
		const roam = dir.startsWith("roam/plugins/");
		if (roam && roamChecks) return true;
		if (
			dir === "roam/plugins/codex-provider" &&
			files.some((file) => file.startsWith("pi/extensions/codex-wire/src/"))
		)
			return true;
		for (const source of sharedSources.get(dir)?.keys() ?? []) {
			if (files.some((file) => file.startsWith(source + "/"))) return true;
		}
		if (contracts.length === 0 || !roam) return false;
		// Opt-in plugins also ship PCC's registry contract in their generated copy.
		const pkg = JSON.parse(
			readFileSync(join(root, dir, "package.json"), "utf8"),
		);
		const words = pkg.scripts?.["sync:shared"]?.split(/\s+/) ?? [];
		return contracts.some((name) => words.includes(name));
	});
}

export function indexWorkspaces(root) {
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

	return { allWorkspaces, internalDeps };
}

export function orderByDependencyDepth(dirs, { allWorkspaces, internalDeps }) {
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
	return [...dirs].sort((a, b) => {
		const diff = depthOf(a) - depthOf(b);
		return diff !== 0 ? diff : a.localeCompare(b);
	});
}
