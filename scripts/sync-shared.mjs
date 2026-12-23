import {
	copyFileSync,
	cpSync,
	mkdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import {
	pccContracts,
	sharedSources,
	sharedTarget,
	stageSharedPath,
} from "./shared-sources.mjs";

// Both hosts pack from a single package directory. Keep their imports local
// and stage real files, not links that can escape the standalone package.
const root = dirname(import.meta.dirname);
const dir = process.cwd();
const workspace = relative(root, dir).split(sep).join("/");
const roam = workspace.startsWith("roam/plugins/");
const [extra, ...rest] = process.argv.slice(2);
const contract = pccContracts.get(extra);
if (rest.length || (extra && (!roam || !contract)))
	throw new Error("Only Roam plugins can request a PCC contract");
const sources = sharedSources.get(workspace) ?? (contract && new Map());
if (!sources) throw new Error("No shared sources for " + workspace);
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
if (contract) {
	mkdirSync(target, { recursive: true });
	copyFileSync(
		join(dir, "../codex-conversion", contract),
		join(target, contract),
	);
}
