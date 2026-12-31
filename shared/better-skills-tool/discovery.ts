import {
	relative,
	type SkillEntry,
	type SkillFiles,
	visibleEntries,
} from "./skill-files.ts";
import { InvalidSkillDocument, validateSkill } from "./skill-validation.ts";

const SKILL_FILENAME = "SKILL.md";

export interface CatalogSkill {
	readonly name: string;
	readonly description: string;
	readonly packageName: string;
	readonly category: string | undefined;
	readonly directory: string;
	readonly path: string;
	readonly body?: string;
	readonly standalone?: boolean;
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
	standalonePath?: string,
): Promise<CatalogSkill | null | undefined> {
	const path = standalonePath ?? (await files.join(directory, SKILL_FILENAME));
	try {
		const document = await files.optionalDocument(path, packageName);
		if (!document) return undefined;
		if (standalonePath && !document.frontmatter.description?.trim())
			return null;
		const folder = standalonePath
			? directory.split(/[\\/]/).at(-1)
			: packageName.split("/").at(-1);
		const name = document.frontmatter.name || folder || "";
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
			...(standalonePath && { standalone: true }),
		};
		validateSkill(skill);
		return skill;
	} catch (error) {
		if (!(error instanceof InvalidSkillDocument) || !files.invalidSkill)
			throw error;
		// Ordinary Markdown beside skills need not have skill frontmatter.
		if (!standalonePath) files.invalidSkill(path, error.message);
		return null;
	}
}

async function discoverDirectoryCatalog(
	files: SkillFiles,
	root: string,
	{ isValidCategory, standaloneMarkdown }: SkillRoots,
): Promise<DirectoryCatalog> {
	if (!(await files.exists(root)))
		return { skills: [], hiddenNames: new Set() };
	const hiddenNames = new Set<string>();
	const skills: CatalogSkill[] = [];
	const standalone: CatalogSkill[] = [];
	async function look(entry: SkillEntry): Promise<(CatalogSkill | null)[]> {
		const directory = await files.join(root, entry.name);
		const kind = await files.kind(entry, directory);
		if (standaloneMarkdown && kind === "file" && entry.name.endsWith(".md")) {
			const skill = await loadSkill(
				files,
				root,
				entry.name,
				undefined,
				hiddenNames,
				directory,
			);
			return [skill ?? null];
		}
		if (kind !== "directory") return [];
		const direct = await loadSkill(
			files,
			directory,
			entry.name,
			undefined,
			hiddenNames,
		);
		if (direct !== undefined) return [direct];
		if (!isValidCategory(entry.name)) {
			const problem =
				"category names must contain only lowercase letters, numbers, and single hyphens";
			// One odd folder must not take the rest of the list with it.
			if (!files.invalidSkill) throw new Error(`${entry.name}: ${problem}`);
			files.invalidSkill(directory, problem);
			return [];
		}
		return Promise.all(
			(await visibleEntries(files, directory)).map(async (child) => {
				const childDirectory = await files.join(directory, child.name);
				if ((await files.kind(child, childDirectory)) !== "directory")
					return null;
				const skill = await loadSkill(
					files,
					childDirectory,
					`${entry.name}/${child.name}`,
					entry.name,
					hiddenNames,
				);
				return skill ?? null;
			}),
		);
	}
	// A remote machine answers each file separately, so look at them together.
	const found = await Promise.all(
		(await visibleEntries(files, root)).map(look),
	);
	for (const skill of found.flat())
		if (skill) (skill.standalone ? standalone : skills).push(skill);

	const names = new Map<string, string>();
	for (const skill of skills) {
		const existing = names.get(skill.name);
		if (existing) {
			const problem = `Duplicate skill name "${skill.name}" in packages ${existing} and ${skill.packageName}`;
			if (!files.invalidSkill) throw new Error(problem);
			files.invalidSkill(skill.path, problem);
			continue;
		}
		names.set(skill.name, skill.packageName);
	}
	// A loose document must not displace an existing package of the same name.
	for (const skill of standalone) {
		if (names.has(skill.name)) continue;
		names.set(skill.name, skill.packageName);
		skills.push(skill);
	}
	return { skills: sortSkills(skills), hiddenNames };
}

async function discoverNestedCatalog(
	files: SkillFiles,
	root: string,
	hiddenNames: Set<string>,
	skip: readonly string[] = [],
): Promise<CatalogSkill[]> {
	const visited = new Set<string>();
	async function visit(
		directory: string,
		folder: string,
	): Promise<CatalogSkill[]> {
		const canonical = await files.canonical(directory);
		if (visited.has(canonical)) return [];
		visited.add(canonical);
		const skill = await loadSkill(
			files,
			directory,
			folder,
			"session",
			hiddenNames,
		);
		if (skill !== undefined) return skill ? [skill] : [];
		// A remote machine answers each file separately, so look at the entries together.
		const found = await Promise.all(
			(await visibleEntries(files, directory)).map(async (entry) => {
				if (entry.name === "node_modules") return [];
				if (directory === root && skip.includes(entry.name)) return [];
				const path = await files.join(directory, entry.name);
				const kind = await files.kind(entry, path);
				if (kind === "directory") return visit(path, entry.name);
				if (
					directory !== root ||
					kind !== "file" ||
					!entry.name.endsWith(".md")
				)
					return [];
				const loose = await loadSkill(
					files,
					root,
					entry.name,
					"session",
					hiddenNames,
					path,
				);
				return loose ? [loose] : [];
			}),
		);
		return found.flat();
	}
	return visit(root, "skills");
}

async function projectSkillDirs(
	files: SkillFiles,
	cwd: string,
	{
		excludedProjectRoots,
		projectFolders = [".agents"],
		walkOutsideGit,
	}: SkillRoots,
): Promise<string[]> {
	const roots: string[] = [];
	let dir = cwd;
	const rootsAt = async (at: string) =>
		(
			await Promise.all(
				projectFolders.map((folder) => files.join(at, folder, "skills")),
			)
		).filter((root) =>
			excludedProjectRoots.every((home) => relative(home, root) !== ""),
		);
	const localRoots = await rootsAt(cwd);
	while (true) {
		roots.push(...(await rootsAt(dir)));
		if (await files.exists(await files.join(dir, ".git"))) return roots;
		const parent = await files.absolute(await files.join(dir, ".."));
		// Roam follows ancestors outside Git; terminal and existing installs stay local.
		if (parent === dir) {
			return walkOutsideGit ? roots : localRoots;
		}
		dir = parent;
	}
}

interface SkillRoots {
	walkOutsideGit?: boolean;
	standaloneMarkdown?: boolean;
	sessionRoot: string | undefined;
	projectCwd: string | undefined;
	/** Folders that hold project skills, nearest place first and in this order there. */
	projectFolders?: readonly string[];
	/** Home roots a project walk must not take for the project's own. */
	excludedProjectRoots: readonly string[];
	/** `skip`: folders at the root somebody else manages. */
	globalRoots: {
		root: string;
		recursive?: boolean;
		skip?: readonly string[];
	}[];
	isValidCategory: (name: string) => boolean;
	// Pi supplies its native ignore rules and standalone project Markdown files.
	loadProjectSkills?: (cwd: string, roots: string[]) => DirectoryCatalog;
}

export async function discoverCatalog(files: SkillFiles, options: SkillRoots) {
	const { sessionRoot, projectCwd, globalRoots } = options;
	const byName = new Set<string>();
	const byPath = new Set<string>();
	const skills: CatalogSkill[] = [];
	const add = async (found: readonly CatalogSkill[]): Promise<void> => {
		const paths = await Promise.all(
			found.map(({ path }) => files.canonical(path)),
		);
		for (const [index, skill] of found.entries()) {
			const canonical = paths[index]!;
			if (byName.has(skill.name)) continue;
			byName.add(skill.name);
			if (byPath.has(canonical)) continue;
			byPath.add(canonical);
			skills.push(skill);
		}
	};

	if (sessionRoot) {
		const sessionCatalog = await discoverDirectoryCatalog(
			files,
			sessionRoot,
			options,
		);
		await add(
			sessionCatalog.skills.map((skill) => ({ ...skill, category: "session" })),
		);
		for (const name of sessionCatalog.hiddenNames) byName.add(name);
	}

	if (projectCwd) {
		const roots = await projectSkillDirs(files, projectCwd, options);
		if (options.loadProjectSkills) {
			const catalog = options.loadProjectSkills(projectCwd, roots);
			await add(
				catalog.skills.map((skill) => ({ ...skill, category: "session" })),
			);
			for (const name of catalog.hiddenNames) byName.add(name);
		} else {
			const catalogs = await Promise.all(
				roots.map(async (root) => {
					const hiddenNames = new Set<string>();
					const skills = (await files.exists(root))
						? await discoverNestedCatalog(files, root, hiddenNames)
						: [];
					return { skills, hiddenNames };
				}),
			);
			for (const { skills: found, hiddenNames } of catalogs) {
				await add(found);
				// A disabled local skill also shadows less specific ancestor roots.
				for (const name of hiddenNames) byName.add(name);
			}
		}
	}
	// Read together, taken in order: the first of two with one name counts.
	const globals = await Promise.all(
		globalRoots.map(async ({ root, recursive, skip }) =>
			recursive
				? (await discoverNestedCatalog(files, root, new Set(), skip)).map(
						(skill) => ({ ...skill, category: undefined }),
					)
				: (await discoverDirectoryCatalog(files, root, options)).skills,
		),
	);
	await add(globals.flat());
	return sortSkills(skills);
}
