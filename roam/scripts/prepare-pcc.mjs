import {
	cpSync,
	lstatSync,
	mkdtempSync,
	realpathSync,
	renameSync,
	rmSync,
	unlinkSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import pcc from "../plugins/codex-conversion/package.json" with { type: "json" };

// Chord confines standalone worker builds to the plugin directory. Materialize
// Bun's resolved runtime packages there, preserving the dependency boundary.
const modules = join(
	import.meta.dirname,
	"../plugins/codex-conversion/node_modules",
);
const target = join(modules, "psychoscript");
// Bun can leave a previously materialized directory in place across upgrades.
const source = realpathSync(target);
const require = createRequire(join(source, "package.json"));
const installed = require("./package.json");
if (installed.version !== pcc.dependencies.psychoscript) {
	throw new Error(
		`PCC requires Psychoscript ${pcc.dependencies.psychoscript}, found ${installed.version}. Remove ${target} and run bun install --frozen-lockfile at the repository root before retrying.`,
	);
}
if (lstatSync(target).isSymbolicLink()) {
	const stage = mkdtempSync(join(modules, ".psychoscript-"));
	const copy = join(stage, "psychoscript");
	try {
		cpSync(source, copy, { recursive: true });
		for (const name of Object.keys(installed.dependencies)) {
			const dependency = dirname(require.resolve(`${name}/package.json`));
			cpSync(dependency, join(copy, "node_modules", name), { recursive: true });
		}
		unlinkSync(target);
		renameSync(copy, target);
	} finally {
		rmSync(stage, { recursive: true, force: true });
	}
}
