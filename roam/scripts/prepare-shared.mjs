import { cpSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";

// Chord builds from the plugin directory alone. Copy real files, not links
// back into the checkout, so the same imports work in a standalone archive.
const plugin = process.cwd();
if (dirname(plugin) !== join(import.meta.dirname, "../plugins")) {
	throw new Error("Run prepare-shared from a Roam plugin directory");
}
const source = join(
	import.meta.dirname,
	"../../pi/extensions",
	basename(plugin),
	"src/shared",
);
statSync(source);
const target = join(plugin, "shared");
rmSync(target, { recursive: true, force: true });
cpSync(source, target, { recursive: true });
