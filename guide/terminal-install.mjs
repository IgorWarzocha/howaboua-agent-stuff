import { resolve } from "node:path";
import { indexWorkspaces } from "../scripts/workspace-dirs.mjs";

const { allWorkspaces } = indexWorkspaces(resolve(import.meta.dir, ".."));
const paths = new Map(
	[...allWorkspaces].map(([path, { pkg }]) => [pkg.name, path]),
);

function buildSteps(path) {
	// The root install links the bundles to local packages and builds the Codex workspaces.
	const built = new Set([
		"pi/extensions/codex-conversion",
		"pi/extensions/codex-provider",
		"pi/extensions/codex-wire",
	]);
	const steps = ["bun install --frozen-lockfile"];
	function visit(dir) {
		if (built.has(dir)) return;
		built.add(dir);
		const { pkg } = allWorkspaces.get(dir);
		for (const name of Object.keys(pkg.dependencies ?? {})) {
			const local = paths.get(name);
			if (local) visit(local);
		}
		if (pkg.scripts?.build) steps.push(`bun run --cwd ${dir} build`);
	}
	visit(path);
	return steps;
}

export function terminalInstall({ path, name }, development) {
	if (path === "pi/extensions/codex-wire") {
		return {
			before:
				"Run this in your extension project. Codex Wire is a library, not a Pi extension.",
			commands: development
				? [
						...buildSteps(path),
						"cd ..",
						`npm install ./howaboua-agent-stuff/${path}`,
					].join(" &&\n")
				: `npm install ${name}`,
		};
	}
	if (!development) return { commands: `pi install npm:${name}` };
	const steps = path.startsWith("skills/") ? [] : buildSteps(path);
	steps.push(`pi install ./${path}`);
	return {
		commands: steps.join(" &&\n"),
		after:
			path === "pi/extensions/pulses"
				? "Restart Pi. To run a pulse, keep the main terminal open and connect a worker service such as Shepherdr with Herdr."
				: "Restart Pi to load the new files.",
	};
}
