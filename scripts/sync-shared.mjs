import { copyFileSync, cpSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";

// Both hosts pack from a single package directory. Keep their imports local
// and stage real files, not links that can escape the standalone package.
const root = dirname(import.meta.dirname);
const dir = process.cwd();
const roam = dirname(dir) === join(root, "roam/plugins");
if (!roam && dirname(dir) !== join(root, "pi/extensions"))
	throw new Error("Run sync-shared from a paired extension or plugin");
const [extra, ...rest] = process.argv.slice(2);
if (rest.length || (extra && (!roam || extra !== "pcc-tools")))
	throw new Error("Only Roam plugins can request pcc-tools");
const source = join(root, "shared", basename(dir));
if (!statSync(source).isDirectory())
	throw new Error("Missing shared source: " + source);
const target = join(dir, roam ? "shared" : "src/shared");
rmSync(target, { recursive: true, force: true });
cpSync(source, target, { recursive: true });
if (extra === "pcc-tools") {
	copyFileSync(
		join(dir, "../codex-conversion/tool-presentation.ts"),
		join(target, "tool-presentation.ts"),
	);
}
