import {
	copyFileSync,
	cpSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import {
	sharedSources,
	sharedTarget,
	stageSharedPath,
} from "./shared-sources.mjs";

// Both hosts pack from a single package directory. Keep their imports local
// and stage real files, not links that can escape the standalone package.
const root = dirname(import.meta.dirname);
const dir = process.cwd();
const workspace = relative(root, dir).split(sep).join("/");
const sources = sharedSources.get(workspace);
if (!sources) throw new Error("No shared sources for " + workspace);
const roam = workspace.startsWith("roam/plugins/");
const [extra, ...rest] = process.argv.slice(2);
if (rest.length || (extra && (!roam || extra !== "pcc-tools")))
	throw new Error("Only Roam plugins can request pcc-tools");
for (const source of sources.keys()) {
	if (!statSync(join(root, source)).isDirectory())
		throw new Error("Missing shared source: " + source);
}
const target = join(dir, sharedTarget(workspace));
rmSync(target, { recursive: true, force: true });
for (const [source, folder] of sources) {
	const from = join(root, source);
	cpSync(from, join(target, folder), {
		filter: (path) =>
			stageSharedPath(workspace, relative(from, path).split(sep).join("/")),
		recursive: true,
		force: false,
		errorOnExist: true,
	});
}
// Bundle the same versioned Markdown the terminal seeds. Web facets cannot read files.
if (workspace === "roam/plugins/live-voice") {
	const template = readFileSync(
		join(
			root,
			"pi/extensions/live-voice/src/providers/openai/REALTIME-SYSTEM-PROMPT.md",
		),
		"utf8",
	);
	writeFileSync(
		join(target, "openai/template.ts"),
		"export const CODEX_VOICE_TEMPLATE =\n\t" +
			JSON.stringify(template) +
			";\n",
	);
}
if (extra === "pcc-tools") {
	copyFileSync(
		join(dir, "../codex-conversion/tool-presentation.ts"),
		join(target, "tool-presentation.ts"),
	);
}
