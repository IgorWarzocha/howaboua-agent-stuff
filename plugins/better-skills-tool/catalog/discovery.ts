import { discoverCatalog, type CatalogSkill } from "../shared/discovery.ts";
import { isWithin, relative, visibleEntries } from "../shared/skill-files.ts";
import { isValidSkillIdentifier } from "../shared/skill-validation.ts";
import { resolveEnvHome, type EnvironmentSkills } from "./environment.ts";

interface DiscoveryOptions {
	/** Custom global root path inside the conversation's execution environment; empty = auto-default. */
	readonly globalRoot?: string;
	/** Custom repo-level skills directory inside the conversation's execution environment; empty = `<cwd>/.pi/skills`. */
	readonly sessionRoot?: string;
	/** Include trusted repo-level skills (`.pi/skills` and ancestor `.agents/skills` up to `.git`). */
	readonly includeProjectSkills: boolean;
	/** Include default user-level skills (`~/.config/pi/skills`, `~/.pi/agent/skills`, `~/.agents/skills`) when `globalRoot` is empty. */
	readonly includeUserSkills?: boolean;
	/** Exclude user-level `~/.agents/skills` because other coding agents share it. */
	readonly excludeUserAgentsSkills: boolean;
}

async function resolveGlobalRoots(
	files: EnvironmentSkills,
	configured: string | undefined,
	home: string | undefined,
	userAgentsRoot: string | undefined,
	includeUserSkills: boolean,
	excludeUserAgentsSkills: boolean,
): Promise<string[]> {
	const trimmed = configured?.trim();
	if (trimmed) {
		const expanded = await files.configuredRoot(trimmed, home);
		if (
			!expanded ||
			(excludeUserAgentsSkills &&
				userAgentsRoot &&
				isWithin(userAgentsRoot, expanded))
		)
			return [];
		return [expanded];
	}
	if (!includeUserSkills || !home) return [];
	const configRoot = await files.absolute(
		await files.join(home, ".config", "pi", "skills"),
	);
	const agentRoot = await files.absolute(
		await files.join(home, ".pi", "agent", "skills"),
	);
	const roots: string[] = [];
	if (
		(await files.exists(configRoot)) &&
		(await visibleEntries(files, configRoot)).length > 0
	)
		roots.push(configRoot);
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
	files: EnvironmentSkills,
	options: DiscoveryOptions,
): Promise<CatalogSkill[]> {
	const home = await resolveEnvHome(files.env, files.context);
	const cwd = await files.absolute(files.env.cwd);
	const userAgentsRoot = home
		? await files.absolute(await files.join(home, ".agents", "skills"))
		: undefined;

	let sessionRoot: string | undefined;
	if (options.includeProjectSkills) {
		const path = options.sessionRoot?.trim();
		sessionRoot = path
			? await files.configuredRoot(path, home)
			: await files.join(cwd, ".pi", "skills");
	}

	const globalRoots = await resolveGlobalRoots(
		files,
		options.globalRoot,
		home,
		userAgentsRoot,
		options.includeUserSkills ?? true,
		options.excludeUserAgentsSkills,
	);
	return discoverCatalog(files, {
		standaloneMarkdown: true,
		sessionRoot,
		projectCwd: options.includeProjectSkills ? cwd : undefined,
		excludedAgentsRoot: options.excludeUserAgentsSkills
			? userAgentsRoot
			: undefined,
		globalRoots: globalRoots.map((root) => ({
			root,
			recursive:
				userAgentsRoot !== undefined && relative(userAgentsRoot, root) === "",
		})),
		isValidCategory: isValidSkillIdentifier,
	});
}
