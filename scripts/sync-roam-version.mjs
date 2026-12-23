import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { format } from "oxfmt";

// Changesets and preview tags version package.json. Roam reads plugin.json.
export async function syncRoamVersion(directory, version) {
	const path = join(directory, "plugin.json");
	const plugin = JSON.parse(readFileSync(path, "utf8"));
	if (plugin.version === version) return;
	plugin.version = version;
	// The API ignores .oxfmtrc.json and defaults to wider lines than the checks.
	const { code, errors } = await format(path, JSON.stringify(plugin), {
		useTabs: true,
		printWidth: 80,
	});
	if (errors.length) throw new Error("Could not format " + path);
	writeFileSync(path, code);
}
