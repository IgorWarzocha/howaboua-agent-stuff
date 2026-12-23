import { homedir } from "node:os";
import { join } from "node:path";
import {
	DefaultPackageManager,
	getAgentDir,
	loadSkills,
	SettingsManager,
	type ExtensionContext,
	type Skill,
} from "@earendil-works/pi-coding-agent";
import { isWithin } from "./shared/skill-files.js";

/** Refresh local additions without reloading extensions or resolving installed packages. */
export async function liveSkills(
	loaded: readonly Skill[],
	ctx: ExtensionContext,
	paths: readonly string[],
): Promise<readonly Skill[]> {
	// With no Pi catalog, discovery already reads the fallback directories live.
	if (!loaded.length) return loaded;
	const agentDir = getAgentDir();
	const projectTrusted = ctx.isProjectTrusted();
	const filters = paths.filter((path) => /^[!+-]/.test(path));
	const settingsManager = SettingsManager.inMemory(
		{ skills: filters },
		{ projectTrusted },
	);
	if (projectTrusted && filters.length)
		settingsManager.setProjectSkillPaths(filters);
	const manager = new DefaultPackageManager({
		cwd: ctx.cwd,
		agentDir,
		settingsManager,
	});
	const { skills } = await manager.resolve();
	const known = new Set(loaded.map((skill) => skill.filePath));
	const excluded = join(homedir(), ".agents", "skills");
	const additions = skills.filter(
		({ enabled, path }) =>
			enabled && !known.has(path) && !isWithin(excluded, path),
	);
	if (!additions.length) return loaded;
	const { skills: discovered } = loadSkills({
		cwd: ctx.cwd,
		agentDir,
		includeDefaults: false,
		skillPaths: additions.map(({ path }) => path),
	});
	const names = new Set(loaded.map((skill) => skill.name));
	const projectPaths = new Set(
		additions
			.filter(({ metadata }) => metadata.scope === "project")
			.map(({ path }) => path),
	);
	return [
		...loaded,
		...discovered
			.filter((skill) => !names.has(skill.name))
			.map((skill) =>
				projectPaths.has(skill.filePath)
					? {
							...skill,
							sourceInfo: { ...skill.sourceInfo, scope: "project" as const },
						}
					: skill,
			),
	];
}
