import { discoverCatalog, type CatalogSkill } from "../shared/discovery.ts";
import { isValidSkillIdentifier } from "../shared/skill-validation.ts";
import type { EnvironmentSkills } from "./environment.ts";

/** `atHome`: from the home folder, so further away than anything in the project. */
export type FileSkill = CatalogSkill & { atHome: boolean };

interface DiscoveryOptions {
	/** An extra home folder from an older setup, read first. */
	readonly globalRoot?: string;
	/** An extra project folder from an older setup, instead of `.pi/skills`. */
	readonly sessionRoot?: string;
	readonly includeProjectSkills: boolean;
	readonly includeUserSkills: boolean;
}

/** Where the agents people use keep a project's skills. */
const PROJECT_FOLDERS = [
	".agents",
	".claude",
	".gemini",
	".cursor",
	".opencode",
] as const;

/** The same at home. A skill an app manages itself is no use to another one, so those are skipped. */
const HOME_FOLDERS: {
	path: readonly string[];
	/** Folders at the root are categories. Elsewhere they only group. */
	categories?: true;
	skip?: readonly string[];
}[] = [
	{ path: [".config", "pi", "skills"], categories: true },
	{ path: [".pi", "agent", "skills"], categories: true },
	{ path: [".agents", "skills"] },
	{ path: [".claude", "skills"], skip: ["synced"] },
	{ path: [".gemini", "skills"] },
	{ path: [".cursor", "skills"] },
	{ path: [".config", "opencode", "skills"] },
	// Codex keeps its own under a hidden folder, which no look enters.
	{ path: [".codex", "skills"] },
];

/** Skills in files, the project's before the home folder's. */
export async function discoverVisibleSkills(
	files: EnvironmentSkills,
	options: DiscoveryOptions,
	home: string | undefined,
	folder = files.env.cwd,
): Promise<FileSkill[]> {
	const { includeProjectSkills, includeUserSkills } = options;
	if (!includeProjectSkills && !includeUserSkills) return [];
	const cwd = await files.absolute(folder);
	const homeRoots = home
		? await Promise.all(
				HOME_FOLDERS.map(async ({ path, categories, skip = [] }) => ({
					root: await files.absolute(await files.join(home, ...path)),
					recursive: !categories,
					skip,
				})),
			)
		: [];
	const extra = options.globalRoot?.trim();
	const extraRoot = extra && (await files.configuredRoot(extra, home));
	const present = includeUserSkills
		? await Promise.all(
				[...(extraRoot ? [{ root: extraRoot }] : []), ...homeRoots].map(
					async (at) => ((await files.exists(at.root)) ? [at] : []),
				),
			)
		: [];
	const projectRoot = options.sessionRoot?.trim();
	const homes = [
		...(extraRoot ? [extraRoot] : []),
		...homeRoots.map(({ root }) => root),
	];
	const found = await discoverCatalog(files, {
		standaloneMarkdown: true,
		sessionRoot: !includeProjectSkills
			? undefined
			: projectRoot
				? await files.configuredRoot(projectRoot, home)
				: await files.join(cwd, ".pi", "skills"),
		projectCwd: includeProjectSkills && home ? cwd : undefined,
		projectFolders: PROJECT_FOLDERS,
		walkOutsideGit: true,
		excludedProjectRoots: homeRoots.map(({ root }) => root),
		globalRoots: present.flat(),
		isValidCategory: isValidSkillIdentifier,
	});
	return found.map((skill) => ({
		...skill,
		atHome: homes.some(
			(root) =>
				skill.path.startsWith(root + "/") || skill.path.startsWith(root + "\\"),
		),
	}));
}
