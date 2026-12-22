import { existsSync, globSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { createOptions, createSession } from "knip/session";
import { sharedSources, sharedTarget } from "./shared-sources.mjs";

const kinds = ["exports", "types", "nsExports", "nsTypes"];

// A local reference can hide an unused export in a permissive workspace.
// Recheck those workspaces only: simply dropping them would lose genuine
// consumers (e.g. codexIdentity is imported only in the Pi provider).
async function strictIssues({ cwd, selectedWorkspaces }) {
	const options = await createOptions({
		cwd,
		isSession: true,
		gitignore: false,
		isShowProgress: false,
		includedIssueTypes: [...kinds, "files"],
	});
	const { workspaces } = options.parsedConfig;
	options.workspace = [...sharedSources.keys()].filter(
		(dir) =>
			(!selectedWorkspaces || selectedWorkspaces.includes(dir)) &&
			workspaces[dir]?.ignoreExportsUsedInFile,
	);
	if (!options.workspace.length) return;
	for (const dir of options.workspace)
		workspaces[dir].ignoreExportsUsedInFile = false;
	options.preprocessor = [];
	return (await createSession(options)).getResults().issues;
}

// Reconcile only identical, reachable copies within the current analysis.
// A missing package dependency or an unused file is still a per-package error.
function stagedCopies({ cwd, issues, selectedWorkspaces }) {
	const destinations = new Map();
	for (const [dir, sources] of sharedSources) {
		if (selectedWorkspaces && !selectedWorkspaces.includes(dir)) continue;
		for (const [source, folder] of sources) {
			if (!destinations.has(source)) destinations.set(source, []);
			destinations.get(source).push(posix.join(dir, sharedTarget(dir), folder));
		}
	}
	const siblings = new Map();
	for (const [source, targets] of destinations) {
		if (targets.length < 2) continue;
		for (const file of globSync("**/*.ts", { cwd: join(cwd, source) })) {
			const original = readFileSync(join(cwd, source, file));
			const copies = targets
				.map((target) => posix.join(target, file.replaceAll("\\", "/")))
				.filter(
					(path) =>
						!issues.files[path] &&
						existsSync(join(cwd, path)) &&
						original.equals(readFileSync(join(cwd, path))),
				);
			for (const path of copies) siblings.set(path, copies);
		}
	}
	return siblings;
}

export default async function sharedExports(report) {
	const { issues, counters } = report;
	const siblings = stagedCopies(report);
	const strict = await strictIssues(report);
	for (const kind of kinds) {
		for (const [path, symbols] of Object.entries(issues[kind])) {
			const copies = siblings.get(path);
			if (!copies) continue;
			for (const symbol of Object.keys(symbols)) {
				if (
					copies.every(
						(copy) =>
							strict?.files[copy] ||
							kinds.some(
								(key) =>
									issues[key][copy]?.[symbol] || strict?.[key][copy]?.[symbol],
							),
					)
				)
					continue;
				delete symbols[symbol];
				counters[kind]--;
			}
		}
	}
	return report;
}
