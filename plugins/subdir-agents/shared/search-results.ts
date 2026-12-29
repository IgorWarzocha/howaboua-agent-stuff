import type { SearchOutput } from "./shell-commands.ts";

const maxLines = 250;
const maxFolders = 32;

// One path per folder is enough to find its guidance. Candidates only: a match
// can contain anything, so each host confirms them on its own machine.
export function searchResultPaths(
	output: string,
	search?: SearchOutput,
): string[] {
	const paths = new Map<string, string>();
	for (const raw of output.split(/\r?\n/, maxLines)) {
		const line = raw.trim();
		const separator = line.indexOf(":", /^[a-z]:[\\/]/i.test(line) ? 2 : 0);
		if (!search?.listing && separator < 0) continue;
		const path = search?.listing ? line : line.slice(0, separator);
		const prefix = search?.prefix;
		if (
			prefix &&
			prefix !== "." &&
			!path.startsWith(prefix.replace(/\/$/, "") + "/")
		)
			continue;
		const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
		// A listing without line numbers prints bare paths. Without a folder in
		// them they add nothing to the folder being searched.
		if (slash < 1 || path.length > 1024 || path.includes("\0")) continue;
		const folder = path.slice(0, slash);
		if (!paths.has(folder)) paths.set(folder, path);
		if (paths.size === maxFolders) break;
	}
	return [...paths.values()];
}
