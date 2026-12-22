import { relative, visibleEntries, type SkillFiles } from "./skill-files.ts";
import { validateSkill } from "./skill-validation.ts";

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

interface DirectoryCatalog {
	readonly skills: CatalogSkill[];
	readonly hiddenNames: Set<string>;
}

function categoryRank(category: string | undefined): number {
	if (!category) return 0;
	if (category === "session") return 1;
	return 2;
}

export function sortSkills(skills: CatalogSkill[]): CatalogSkill[] {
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
	requireMatchingFolder: boolean,
): Promise<CatalogSkill | null | undefined> {
	const path = await files.join(directory, SKILL_FILENAME);
	if (!(await files.exists(path))) return undefined;
	const document = await files.document(path, packageName);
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
	validateSkill(skill, requireMatchingFolder ? folder : undefined);
	return skill;
}

async function discoverDirectoryCatalog(
	files: SkillFiles,
	root: string,
	{ requireMatchingFolder, isValidCategory }: SkillRoots,
): Promise<DirectoryCatalog> {
	if (!(await files.exists(root)))
		return { skills: [], hiddenNames: new Set() };
	const hiddenNames = new Set<string>();
	const skills: CatalogSkill[] = [];
	for (const entry of await visibleEntries(files, root)) {
		const directory = await files.join(root, entry.name);
		if ((await files.kind(entry, directory)) !== "directory") continue;
		const direct = await loadSkill(
			files,
			directory,
			entry.name,
			undefined,
			hiddenNames,
			requireMatchingFolder,
		);
		if (direct !== undefined) {
			if (direct) skills.push(direct);
			continue;
		}
		if (!isValidCategory(entry.name)) {
			throw new Error(
				`${entry.name}: category names must contain only lowercase letters, numbers, and single hyphens`,
			);
		}
		for (const child of await visibleEntries(files, directory)) {
			const childDirectory = await files.join(directory, child.name);
			if ((await files.kind(child, childDirectory)) !== "directory") continue;
			const skill = await loadSkill(
				files,
				childDirectory,
				`${entry.name}/${child.name}`,
				entry.name,
				hiddenNames,
				requireMatchingFolder,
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
			true,
		);
		if (skill !== undefined) {
			if (skill) skills.push(skill);
			return;
		}
		for (const entry of await visibleEntries(files, directory)) {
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

interface SkillRoots {
	sessionRoot: string | undefined;
	projectCwd: string | undefined;
	excludedAgentsRoot: string | undefined;
	globalRoots: { root: string; recursive?: boolean }[];
	requireMatchingFolder: boolean;
	isValidCategory: (name: string) => boolean;
	// Pi supplies its native ignore rules and standalone project Markdown files.
	loadProjectSkills?: (cwd: string, roots: string[]) => DirectoryCatalog;
}

export async function discoverCatalog(files: SkillFiles, options: SkillRoots) {
	const { sessionRoot, projectCwd, excludedAgentsRoot, globalRoots } = options;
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
		const sessionCatalog = await discoverDirectoryCatalog(
			files,
			sessionRoot,
			options,
		);
		for (const skill of sessionCatalog.skills)
			await add({ ...skill, category: "session" });
		for (const name of sessionCatalog.hiddenNames) byName.add(name);
	}

	if (projectCwd) {
		const roots = await projectAgentsSkillDirs(
			files,
			projectCwd,
			excludedAgentsRoot,
		);
		if (options.loadProjectSkills) {
			const catalog = options.loadProjectSkills(projectCwd, roots);
			for (const skill of catalog.skills)
				await add({ ...skill, category: "session" });
			for (const name of catalog.hiddenNames) byName.add(name);
		} else {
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
	}
	for (const { root, recursive } of globalRoots) {
		const catalog = recursive
			? await discoverProjectAgentsCatalog(files, root, new Set())
			: (await discoverDirectoryCatalog(files, root, options)).skills;
		for (const skill of catalog)
			await add(recursive ? { ...skill, category: undefined } : skill);
	}
	return sortSkills(skills);
}
