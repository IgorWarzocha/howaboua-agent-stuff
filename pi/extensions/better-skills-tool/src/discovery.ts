import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { getAgentDir, loadSkills } from "@earendil-works/pi-coding-agent";
import {
	discoverCatalog,
	sortSkills,
	type CatalogSkill,
} from "./shared/discovery.js";
import { isWithin, type SkillFiles } from "./shared/skill-files.js";
import { isKebabCase } from "./shared/skill-validation.js";
import { localSkillFiles } from "./skill-files.js";

export interface LoadedSkill {
	name: string;
	description: string;
	filePath: string;
	baseDir: string;
	disableModelInvocation?: boolean;
	sourceInfo?: { scope?: string };
}

function loadedSkillCategory(
	skill: LoadedSkill,
	globalRoot: string,
	sessionRoot: string | undefined,
): string | undefined {
	const directory = resolve(skill.baseDir);
	if (sessionRoot && isWithin(resolve(sessionRoot), directory))
		return "session";
	if (skill.sourceInfo?.scope === "project") return "session";
	if (!isWithin(resolve(globalRoot), directory)) return undefined;
	const [category, nested] = relative(resolve(globalRoot), directory).split(
		sep,
	);
	return category && nested ? category : undefined;
}

function catalogLoadedSkill(
	skill: LoadedSkill,
	globalRoot: string,
	sessionRoot: string | undefined,
): CatalogSkill {
	return {
		name: skill.name,
		description: skill.description,
		packageName: skill.name,
		category: loadedSkillCategory(skill, globalRoot, sessionRoot),
		directory: resolve(skill.baseDir),
		path: resolve(skill.filePath),
	};
}

interface SkillDiscoveryOptions {
	globalRoot?: string;
	projectCwd?: string | undefined;
	loadedSkills?: readonly LoadedSkill[];
}

export async function discoverVisibleSkills(
	{
		globalRoot = join(getAgentDir(), "skills"),
		projectCwd,
		loadedSkills = [],
	}: SkillDiscoveryOptions = {},
	files: SkillFiles = localSkillFiles(),
): Promise<CatalogSkill[]> {
	const sessionRoot = projectCwd
		? resolve(projectCwd, ".pi", "skills")
		: undefined;
	const userAgentsRoot = resolve(
		process.env["HOME"] || homedir(),
		".agents",
		"skills",
	);
	if (loadedSkills.length > 0) {
		return sortSkills(
			loadedSkills
				.filter(
					(skill) =>
						!skill.disableModelInvocation &&
						!isWithin(userAgentsRoot, resolve(skill.filePath)),
				)
				.map((skill) => catalogLoadedSkill(skill, globalRoot, sessionRoot)),
		);
	}

	return discoverCatalog(files, {
		sessionRoot,
		projectCwd: projectCwd ? resolve(projectCwd) : undefined,
		excludedAgentsRoot: userAgentsRoot,
		globalRoots: [{ root: resolve(globalRoot) }],
		requireMatchingFolder: false,
		isValidCategory: isKebabCase,
		loadProjectSkills(cwd, roots) {
			const { skills } = loadSkills({
				cwd,
				agentDir: getAgentDir(),
				includeDefaults: false,
				skillPaths: roots.filter((root) => existsSync(root)),
			});
			return {
				skills: skills
					.filter((skill) => !skill.disableModelInvocation)
					.map((skill) => catalogLoadedSkill(skill, globalRoot, sessionRoot)),
				hiddenNames: new Set(
					skills
						.filter((skill) => skill.disableModelInvocation)
						.map((skill) => skill.name),
				),
			};
		},
	});
}
