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

// Chord confines standalone worker builds to the plugin directory. Materialize
// Bun's resolved runtime packages there, preserving the dependency boundary.
const modules = join(
	import.meta.dirname,
	"../plugins/codex-conversion/node_modules",
);
const target = join(modules, "psychoscript");
if (lstatSync(target).isSymbolicLink()) {
	const source = realpathSync(target);
	const require = createRequire(join(source, "package.json"));
	const stage = mkdtempSync(join(modules, ".psychoscript-"));
	const copy = join(stage, "psychoscript");
	try {
		cpSync(source, copy, { recursive: true });
		for (const name of Object.keys(require("./package.json").dependencies)) {
			const dependency = dirname(require.resolve(`${name}/package.json`));
			cpSync(dependency, join(copy, "node_modules", name), { recursive: true });
		}
		unlinkSync(target);
		renameSync(copy, target);
	} finally {
		rmSync(stage, { recursive: true, force: true });
	}
}
