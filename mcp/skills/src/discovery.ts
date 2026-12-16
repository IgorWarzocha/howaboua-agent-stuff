import {
	type Dirent,
	existsSync,
	readdirSync,
	readFileSync,
	realpathSync,
	statSync,
} from "node:fs";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
	parseSkillDocument,
	parseStandaloneSkillDocument,
	validateSkill,
} from "./skill-document.js";

type SkillCategory = string | undefined;

export interface CatalogSkill {
	name: string;
	description: string;
	packageName: string;
	category: SkillCategory;
	directory: string;
	path: string;
	// Pi can supply metadata without loading the body.
	body?: string;
	standalone?: boolean;
}

export function directoryEntries(directory: string): Dirent[] {
	return readdirSync(directory, { withFileTypes: true })
		.sort((left, right) => left.name.localeCompare(right.name))
		.filter((entry) => !entry.name.startsWith("."));
}

export function entryKind(
	entry: Dirent,
	path: string,
): "directory" | "file" | undefined {
	if (entry.isDirectory()) return "directory";
	if (entry.isFile()) return "file";
	if (!entry.isSymbolicLink()) return undefined;
	try {
		const target = statSync(path);
		if (target.isDirectory()) return "directory";
		if (target.isFile()) return "file";
	} catch {
		return undefined;
	}
	return undefined;
}

export function isWithin(root: string, path: string): boolean {
	const child = relative(root, path);
	return (
		child === "" ||
		(!child.startsWith(`..${sep}`) && child !== ".." && !isAbsolute(child))
	);
}

interface DirStat {
	path: string;
	mtimeMs: number;
	ino: number;
	dev: number;
}

interface FileStat extends DirStat {
	size: number;
}

interface CachedParsedSkill {
	stat: FileStat;
	standalone: boolean;
	skill: Omit<
		CatalogSkill,
		"packageName" | "category" | "directory" | "path"
	> | null;
}

interface CachedDirectoryDiscovery {
	watchedDirs: DirStat[];
	watchedFiles: FileStat[];
	skills: CatalogSkill[];
}

const parsedSkillCache = new Map<string, CachedParsedSkill>();
const directoryDiscoveryCache = new Map<string, CachedDirectoryDiscovery>();
const MAX_PARSED_SKILL_CACHE = 512;
const MAX_DIRECTORY_CACHE = 32;

function statDir(path: string): DirStat | undefined {
	try {
		const info = statSync(path);
		if (!info.isDirectory()) return undefined;
		return { path, mtimeMs: info.mtimeMs, ino: info.ino, dev: info.dev };
	} catch {
		return undefined;
	}
}

function statFile(path: string): FileStat | undefined {
	try {
		const info = statSync(path);
		if (!info.isFile()) return undefined;
		return {
			path,
			mtimeMs: info.mtimeMs,
			size: info.size,
			ino: info.ino,
			dev: info.dev,
		};
	} catch {
		return undefined;
	}
}

function sameDirStat(a: DirStat, b: DirStat | undefined): boolean {
	return (
		b !== undefined &&
		a.mtimeMs === b.mtimeMs &&
		a.ino === b.ino &&
		a.dev === b.dev
	);
}

function sameFileStat(a: FileStat, b: FileStat | undefined): boolean {
	return (
		b !== undefined &&
		a.mtimeMs === b.mtimeMs &&
		a.size === b.size &&
		a.ino === b.ino &&
		a.dev === b.dev
	);
}

function isDiscoveryCacheFresh(cached: CachedDirectoryDiscovery): boolean {
	for (const dir of cached.watchedDirs) {
		if (!sameDirStat(dir, statDir(dir.path))) return false;
	}
	for (const file of cached.watchedFiles) {
		if (!sameFileStat(file, statFile(file.path))) return false;
	}
	return true;
}

function loadSkill(
	directory: string,
	packageName: string,
	category: SkillCategory,
	hiddenPaths: ReadonlySet<string> | undefined,
	watchedFiles: FileStat[],
): CatalogSkill | null | undefined {
	const path = join(directory, "SKILL.md");
	if (!existsSync(path)) return undefined;
	const label = basename(directory);
	const resolvedDir = resolve(directory);
	const resolvedPath = resolve(path);
	const standalone = !hiddenPaths;

	let readTarget = resolvedPath;
	if (standalone) {
		const realPath = realpathSync(path);
		if (!isWithin(realpathSync(directory), realPath)) return null;
		readTarget = realPath;
	} else if (hiddenPaths.has(resolvedPath)) {
		return null;
	}

	const fileStat = statFile(readTarget);
	if (!fileStat) return standalone ? null : undefined;
	// Watch the catalog path so retargeting an intermediate link invalidates discovery.
	watchedFiles.push({ ...fileStat, path: resolvedPath });

	const cacheKey = `${standalone ? "s" : "p"}:${readTarget}:${label}:${packageName}`;
	const cached = parsedSkillCache.get(cacheKey);
	if (
		cached &&
		cached.standalone === standalone &&
		sameFileStat(cached.stat, fileStat)
	) {
		if (!cached.skill) return null;
		return {
			name: cached.skill.name,
			description: cached.skill.description,
			packageName,
			category,
			directory: resolvedDir,
			path: resolvedPath,
			standalone,
		};
	}

	const document = standalone
		? parseStandaloneSkillDocument(
				readFileSync(readTarget, "utf8"),
				packageName,
			)
		: parseSkillDocument(readFileSync(readTarget, "utf8"), packageName);
	if (!document) {
		if (parsedSkillCache.size >= MAX_PARSED_SKILL_CACHE)
			parsedSkillCache.clear();
		parsedSkillCache.set(cacheKey, { stat: fileStat, standalone, skill: null });
		return null;
	}
	const name = document.frontmatter.name || label;
	const description = document.frontmatter.description ?? "";
	validateSkill({
		name,
		description,
		packageName,
		body: document.body,
	});
	if (parsedSkillCache.size >= MAX_PARSED_SKILL_CACHE) parsedSkillCache.clear();
	parsedSkillCache.set(cacheKey, {
		stat: fileStat,
		standalone,
		skill: { name, description },
	});
	// Omit body from catalog metadata; readSkillPackage loads bodies lazily on read.
	return {
		name,
		description,
		packageName,
		category,
		directory: resolvedDir,
		path: resolvedPath,
		standalone,
	};
}

function categoryRank(category: SkillCategory): number {
	if (!category) return 0;
	if (category === "session") return 1;
	return 2;
}

export function sortSkills(skills: CatalogSkill[]): CatalogSkill[] {
	return skills.sort(
		(left, right) =>
			categoryRank(left.category) - categoryRank(right.category) ||
			(left.category ?? "").localeCompare(right.category ?? "") ||
			left.name.localeCompare(right.name),
	);
}

function* memberDirectories(root: string) {
	for (const entry of directoryEntries(root)) {
		const directory = join(root, entry.name);
		if (entryKind(entry, directory) !== "directory") continue;
		yield { name: entry.name, directory };
	}
}

// Pi supplies its own visibility rules. In standalone use, the configured
// directory selects membership and may explicitly link to complete packages.
export function discoverDirectorySkills(
	root: string,
	hiddenPaths?: ReadonlySet<string>,
): CatalogSkill[] {
	if (hiddenPaths && !existsSync(root)) return [];
	const resolvedRoot = resolve(root);
	const cacheKey = hiddenPaths
		? `${resolvedRoot}\0${[...hiddenPaths].sort().join("\0")}`
		: resolvedRoot;
	const cached = directoryDiscoveryCache.get(cacheKey);
	if (cached && isDiscoveryCacheFresh(cached)) {
		return cached.skills.map((skill) => ({ ...skill }));
	}

	const watchedDirs: DirStat[] = [];
	const watchedFiles: FileStat[] = [];
	const rootStat = statDir(resolvedRoot);
	if (rootStat) watchedDirs.push(rootStat);

	const skills: CatalogSkill[] = [];
	for (const { name, directory } of memberDirectories(root)) {
		const memberStat = statDir(directory);
		if (memberStat) watchedDirs.push(memberStat);
		const directSkill = loadSkill(
			directory,
			name,
			undefined,
			hiddenPaths,
			watchedFiles,
		);
		if (directSkill !== undefined) {
			if (directSkill) skills.push(directSkill);
			continue;
		}
		if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
			throw new Error(
				`${name}: category names must contain only lowercase letters, numbers, and single hyphens`,
			);
		}
		for (const child of memberDirectories(directory)) {
			const childStat = statDir(child.directory);
			if (childStat) watchedDirs.push(childStat);
			const skill = loadSkill(
				child.directory,
				`${name}/${child.name}`,
				name,
				hiddenPaths,
				watchedFiles,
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
	const sorted = sortSkills(skills);
	if (directoryDiscoveryCache.size >= MAX_DIRECTORY_CACHE)
		directoryDiscoveryCache.clear();
	directoryDiscoveryCache.set(cacheKey, {
		watchedDirs,
		watchedFiles,
		skills: sorted,
	});
	return sorted.map((skill) => ({ ...skill }));
}
