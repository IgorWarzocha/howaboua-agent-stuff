import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Each host ships its own copy. Require a consumer on either host for each
// export, but check files, imports and dependencies independently in both.
export default function sharedExports(report) {
	const { cwd, issues, counters, selectedWorkspaces } = report;
	const kinds = ["exports", "types", "nsExports", "nsTypes"];
	for (const kind of kinds) {
		const records = issues[kind];
		for (const [path, symbols] of Object.entries(records)) {
			const match =
				/^(pi\/extensions|roam\/plugins)\/([^/]+)\/(?:src\/)?shared\/(.+)$/.exec(
					path,
				);
			if (!match) continue;
			const [, host, name, file] = match;
			const tui = host === "pi/extensions";
			const other = tui ? "roam/plugins/" + name : "pi/extensions/" + name;
			if (selectedWorkspaces && !selectedWorkspaces.includes(other)) continue;
			const copy = other + (tui ? "/shared/" : "/src/shared/") + file;
			if (
				!existsSync(join(cwd, "shared", name, file)) ||
				!existsSync(join(cwd, copy)) ||
				issues.files[copy] ||
				!readFileSync(join(cwd, path)).equals(readFileSync(join(cwd, copy)))
			)
				continue;
			for (const symbol of Object.keys(symbols)) {
				if (kinds.some((key) => issues[key][copy]?.[symbol])) continue;
				delete symbols[symbol];
				counters[kind]--;
			}
		}
	}
	return report;
}
