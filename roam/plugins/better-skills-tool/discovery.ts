// Progressive flat + categorized skill discovery across global and project roots.

import {
	isValidSkillIdentifier,
	parseSkillDocument,
	validateSkill,
} from "./frontmatter.ts";
import {
	expandHomePath,
	relative,
	resolveEnvHome,
	type SkillFiles,
} from "./skill-files.ts";

const SKILL_FILENAME = "SKILL.md";

export interface CatalogSkill {
	readonly name: string;
	readonly description: string;
	readonly packageName: string;
	readonly category: string | undefined;
	readonly directory: string;
	readonly path: string;
	readonly body?: string;
}

export interface DiscoveryOptions {
	/** Custom global root path inside the conversation's execution environment; empty = auto-default. */
	readonly globalRoot?: string;
	/** Custom repo-level skills directory inside the conversation's execution environment; empty = `<cwd>/.pi/skills`. */
	readonly sessionRoot?: string;
	/** Include trusted repo-level skills (`.pi/skills` and ancestor `.agents/skills` up to `.git`). */
	readonly includeProjectSkills: boolean;
	/** Exclude user-level `~/.agents/skills` because other coding agents share it. */
	readonly excludeUserAgentsSkills: boolean;
}

interface DirectoryCatalog {
	readonly skills: CatalogSkill[];
	readonly hiddenNames: Set<string>;
}

function categoryRank(category: string | undefined): number {
	if (!category) return 0;
	if (category === "session") return 1;
	return 2;
}

function sortSkills(skills: CatalogSkill[]): CatalogSkill[] {
	return skills.sort(
		(a, b) =>
			categoryRank(a.category) - categoryRank(b.category) ||
			(a.category ?? "").localeCompare(b.category ?? "") ||
			a.name.localeCompare(b.name),
	);
}

async function loadSkill(
	files: SkillFiles,
	directory: string,
	packageName: string,
	category: string | undefined,
	hiddenNames: Set<string>,
): Promise<CatalogSkill | null | undefined> {
	const path = await files.join(directory, SKILL_FILENAME);
	if (!(await files.exists(path))) return undefined;
	const document = parseSkillDocument(await files.text(path), packageName);
	const folder = packageName.split("/").at(-1) ?? "";
	const name = document.frontmatter.name || folder;
	if (document.frontmatter.disableModelInvocation) {
		if (name) hiddenNames.add(name);
		return null;
	}
	const skill = {
		name,
		description: document.frontmatter.description ?? "",
		packageName,
		category,
		directory,
		path,
		body: document.body,
	};
	validateSkill(skill, folder);
	return skill;
}

async function discoverDirectoryCatalog(
	files: SkillFiles,
	root: string,
): Promise<DirectoryCatalog> {
	if (!(await files.exists(root)))
		return { skills: [], hiddenNames: new Set() };
	const hiddenNames = new Set<string>();
	const skills: CatalogSkill[] = [];
	for (const entry of await files.entries(root)) {
		const directory = await files.join(root, entry.name);
		if ((await files.kind(entry, directory)) !== "directory") continue;
		const direct = await loadSkill(
			files,
			directory,
			entry.name,
			undefined,
			hiddenNames,
		);
		if (direct !== undefined) {
			if (direct) skills.push(direct);
			continue;
		}
		if (!isValidSkillIdentifier(entry.name)) {
			throw new Error(
				`${entry.name}: category names must contain only lowercase letters, numbers, and single hyphens`,
			);
		}
		for (const child of await files.entries(directory)) {
			const childDirectory = await files.join(directory, child.name);
			if ((await files.kind(child, childDirectory)) !== "directory") continue;
			const skill = await loadSkill(
				files,
				childDirectory,
				`${entry.name}/${child.name}`,
				entry.name,
				hiddenNames,
			);
			if (skill) skills.push(skill);
		}
	}

	const names = new Map<string, string>();
	for (const skill of skills) {
		const existing = names.get(skill.name);
		if (existing) {
			throw new Error(
				`Duplicate skill name "${skill.name}" in packages ${existing} and ${skill.packageName}`,
			);
		}
		names.set(skill.name, skill.packageName);
	}
	return { skills: sortSkills(skills), hiddenNames };
}

async function discoverProjectAgentsCatalog(
	files: SkillFiles,
	root: string,
	hiddenNames: Set<string>,
): Promise<CatalogSkill[]> {
	const skills: CatalogSkill[] = [];
	const visited = new Set<string>();
	async function visit(directory: string, folder: string): Promise<void> {
		const canonical = await files.canonical(directory);
		if (visited.has(canonical)) return;
		visited.add(canonical);
		const skill = await loadSkill(
			files,
			directory,
			folder,
			"session",
			hiddenNames,
		);
		if (skill !== undefined) {
			if (skill) skills.push(skill);
			return;
		}
		for (const entry of await files.entries(directory)) {
			if (entry.name === "node_modules") continue;
			const path = await files.join(directory, entry.name);
			if ((await files.kind(entry, path)) === "directory")
				await visit(path, entry.name);
		}
	}
	await visit(root, "skills");
	return skills;
}

async function projectAgentsSkillDirs(
	files: SkillFiles,
	cwd: string,
	userAgentsRoot: string | undefined,
): Promise<string[]> {
	const roots: string[] = [];
	let dir = cwd;
	const localRoot = await files.join(cwd, ".agents", "skills");
	while (true) {
		const candidate = await files.join(dir, ".agents", "skills");
		if (!userAgentsRoot || relative(userAgentsRoot, candidate) !== "") {
			roots.push(candidate);
		}
		if (await files.exists(await files.join(dir, ".git"))) return roots;
		const parent = await files.absolute(await files.join(dir, ".."));
		// Outside Git, do not walk above the working directory.
		if (parent === dir) {
			return !userAgentsRoot || relative(userAgentsRoot, localRoot) !== ""
				? [localRoot]
				: [];
		}
		dir = parent;
	}
}

async function resolveGlobalRoots(
	files: SkillFiles,
	configured: string | undefined,
	home: string | undefined,
	userAgentsRoot: string | undefined,
	excludeUserAgentsSkills: boolean,
): Promise<string[]> {
	const trimmed = configured?.trim();
	if (trimmed) {
		const expanded = await expandHomePath(
			files.env,
			trimmed,
			home,
			files.context,
		);
		return expanded ? [await files.absolute(expanded)] : [];
	}
	if (!home) return [];
	const configRoot = await files.absolute(
		await files.join(home, ".config", "pi", "skills"),
	);
	const agentRoot = await files.absolute(
		await files.join(home, ".pi", "agent", "skills"),
	);
	const roots: string[] = [];
	if (await files.exists(configRoot)) roots.push(configRoot);
	else if (await files.exists(agentRoot)) roots.push(agentRoot);
	if (
		!excludeUserAgentsSkills &&
		userAgentsRoot &&
		(await files.exists(userAgentsRoot))
	) {
		roots.push(userAgentsRoot);
	}
	return roots;
}

/** Discover visible skills across project and global roots, respecting precedence and hidden flags. */
export async function discoverVisibleSkills(
	files: SkillFiles,
	options: DiscoveryOptions,
): Promise<CatalogSkill[]> {
	const home = await resolveEnvHome(files.env, files.context);
	const cwd = await files.absolute(files.env.cwd);
	const userAgentsRoot = home
		? await files.absolute(await files.join(home, ".agents", "skills"))
		: undefined;

	const sessionRootRaw = options.sessionRoot?.trim();
	const sessionRoot = options.includeProjectSkills
		? sessionRootRaw
			? await (async () => {
					const expanded = await expandHomePath(
						files.env,
						sessionRootRaw,
						home,
						files.context,
					);
					return expanded ? files.absolute(expanded) : undefined;
				})()
			: await files.join(cwd, ".pi", "skills")
		: undefined;

	const byName = new Set<string>();
	const byPath = new Set<string>();
	const skills: CatalogSkill[] = [];
	const add = async (skill: CatalogSkill): Promise<void> => {
		if (byName.has(skill.name)) return;
		const canonical = await files.canonical(skill.path);
		byName.add(skill.name);
		if (byPath.has(canonical)) return;
		byPath.add(canonical);
		skills.push(skill);
	};

	if (sessionRoot) {
		const sessionCatalog = await discoverDirectoryCatalog(files, sessionRoot);
		for (const skill of sessionCatalog.skills)
			await add({ ...skill, category: "session" });
		for (const name of sessionCatalog.hiddenNames) byName.add(name);
	}

	if (options.includeProjectSkills) {
		const roots = await projectAgentsSkillDirs(
			files,
			cwd,
			options.excludeUserAgentsSkills ? userAgentsRoot : undefined,
		);
		for (const root of roots) {
			if (!(await files.exists(root))) continue;
			const hiddenNames = new Set<string>();
			for (const skill of await discoverProjectAgentsCatalog(
				files,
				root,
				hiddenNames,
			)) {
				await add(skill);
			}
			// A disabled local skill also shadows less specific ancestor roots.
			for (const name of hiddenNames) byName.add(name);
		}
	}

	const globalRoots = await resolveGlobalRoots(
		files,
		options.globalRoot,
		home,
		userAgentsRoot,
		options.excludeUserAgentsSkills,
	);
	for (const root of globalRoots) {
		const isUserAgents =
			userAgentsRoot !== undefined && relative(userAgentsRoot, root) === "";
		const catalog = isUserAgents
			? await discoverProjectAgentsCatalog(files, root, new Set())
			: (await discoverDirectoryCatalog(files, root)).skills;
		for (const skill of catalog) {
			await add(isUserAgents ? { ...skill, category: undefined } : skill);
		}
	}

	return sortSkills(skills);
}
