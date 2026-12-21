// Skill package inventory, scoped reference resolution, and read receipt tracking.

import { Buffer } from "node:buffer";
import type { CatalogSkill } from "./discovery.ts";
import { parseSkillDocument, validateSkill } from "./frontmatter.ts";
import {
	isAbsolute,
	isWithin,
	relative,
	type SkillFiles,
} from "./skill-files.ts";

export type SkillRead = {
	readonly name: string;
	readonly skillPath: string;
	readonly path: string;
	readonly kind: "skill" | "reference";
};

export interface SkillReadOutput {
	output: string;
	reads: { read: SkillRead; start: number; end: number }[];
}

interface ReferenceEntry {
	readonly reference: string;
	readonly qualified: string;
	readonly path: string;
}

interface SkillReferenceIndex {
	readonly byQualified: Map<string, ReferenceEntry>;
	readonly byShort: Map<string, ReferenceEntry>;
}

type ReadSelection =
	| { readonly kind: "skill"; readonly skill: CatalogSkill }
	| ({
			readonly kind: "reference";
			readonly skill: CatalogSkill;
	  } & ReferenceEntry);

type PackageFileCache = Map<CatalogSkill, string[]>;
type ReferenceCatalog = Map<CatalogSkill, SkillReferenceIndex>;

function withoutMarkdownSuffix(name: string): string {
	return name.replace(/\.md$/i, "");
}

function normalizedPath(name: string): string {
	return name.replaceAll("\\", "/");
}

function stripPathPrefix(name: string, prefix: string): string {
	return name.toLowerCase().startsWith(prefix.toLowerCase())
		? name.slice(prefix.length)
		: name;
}

function referenceCandidates(name: string, skill: CatalogSkill): string[] {
	const normalized = stripPathPrefix(normalizedPath(name), "./");
	const skillRelative = stripPathPrefix(normalized, `${skill.name}/`);
	const packageRelative = stripPathPrefix(skillRelative, "references/");
	return [
		...new Set([
			normalized,
			withoutMarkdownSuffix(normalized),
			skillRelative,
			withoutMarkdownSuffix(skillRelative),
			packageRelative,
			withoutMarkdownSuffix(packageRelative),
		]),
	];
}

function findSkillByName(
	skills: CatalogSkill[],
	name: string,
): CatalogSkill | undefined {
	return (
		skills.find((skill) => skill.name === name) ??
		skills.find((skill) => skill.name === withoutMarkdownSuffix(name))
	);
}

async function isOwnSkillDocument(
	name: string,
	skill: CatalogSkill,
	files: SkillFiles,
): Promise<boolean> {
	const normalized = stripPathPrefix(normalizedPath(name), "./").toLowerCase();
	return (
		normalized === "skill.md" ||
		normalized === `${skill.name.toLowerCase()}/skill.md` ||
		(isAbsolute(name) && (await files.absolute(name)) === skill.path)
	);
}

async function getPackageFiles(
	skill: CatalogSkill,
	files: SkillFiles,
	cache: PackageFileCache,
): Promise<string[]> {
	const cached = cache.get(skill);
	if (cached) return cached;
	const root = await files.canonical(skill.directory);
	const paths: string[] = [];
	const visited = new Set<string>();

	async function listAssetEntries(directory: string): Promise<void> {
		for (const entry of await files.entries(directory)) {
			const path = await files.join(directory, entry.name);
			if (!(await files.kind(entry, path))) continue;
			const realPath = await files.optionalCanonical(path);
			if (realPath && isWithin(root, realPath)) paths.push(path);
		}
	}

	async function visit(directory: string): Promise<void> {
		const realDirectory = await files.canonical(directory);
		if (!isWithin(root, realDirectory) || visited.has(realDirectory)) return;
		visited.add(realDirectory);
		for (const entry of await files.entries(directory)) {
			const path = await files.join(directory, entry.name);
			const kind = await files.kind(entry, path);
			if (!kind) continue;
			const realPath = await files.optionalCanonical(path);
			if (!realPath || !isWithin(root, realPath)) continue;
			if (kind === "directory") {
				if (entry.name === "node_modules") continue;
				if (directory === skill.directory && entry.name === "assets")
					await listAssetEntries(path);
				else await visit(path);
			} else {
				paths.push(path);
			}
		}
	}

	await visit(skill.directory);
	paths.sort((a, b) =>
		a === skill.path ? -1 : b === skill.path ? 1 : a.localeCompare(b),
	);
	cache.set(skill, paths);
	return paths;
}

async function referencesForSkill(
	skill: CatalogSkill,
	files: SkillFiles,
	catalog: ReferenceCatalog,
	cache: PackageFileCache,
): Promise<SkillReferenceIndex> {
	const existing = catalog.get(skill);
	if (existing) return existing;
	const referencesRoot = await files.join(skill.directory, "references");
	const byQualified = new Map<string, ReferenceEntry>();
	const byShort = new Map<string, ReferenceEntry>();
	const pkgFiles = await getPackageFiles(skill, files, cache);
	const refFiles: string[] = [];
	for (const path of pkgFiles) {
		if (path === skill.path || !path.toLowerCase().endsWith(".md")) continue;
		const real = await files.optionalCanonical(path);
		if (!real) continue;
		const info = await files.env.fileInfo(real, files.context);
		files.check();
		if (info.ok && info.value.kind === "file") refFiles.push(path);
	}
	const inReferences = refFiles.filter((path) =>
		isWithin(referencesRoot, path),
	);
	const outsideReferences = refFiles.filter(
		(path) => !isWithin(referencesRoot, path),
	);
	for (const path of inReferences) {
		const reference = relative(referencesRoot, path).replace(/\.md$/i, "");
		const entry: ReferenceEntry = {
			reference,
			qualified: `references/${reference}`,
			path,
		};
		byQualified.set(entry.qualified, entry);
		byShort.set(entry.reference, entry);
	}
	for (const path of outsideReferences) {
		const reference = relative(skill.directory, path).replace(/\.md$/i, "");
		const entry: ReferenceEntry = { reference, qualified: reference, path };
		byQualified.set(entry.qualified, entry);
		// Keep references/ precedence when a root Markdown file shares the same shorthand.
		if (!byShort.has(entry.reference)) byShort.set(entry.reference, entry);
	}
	const index: SkillReferenceIndex = { byQualified, byShort };
	catalog.set(skill, index);
	return index;
}

async function findReference(
	skill: CatalogSkill,
	name: string,
	files: SkillFiles,
	catalog: ReferenceCatalog,
	cache: PackageFileCache,
	preferQualified = false,
): Promise<
	| (ReferenceEntry & {
			readonly kind: "reference";
			readonly skill: CatalogSkill;
	  })
	| undefined
> {
	const { byQualified, byShort } = await referencesForSkill(
		skill,
		files,
		catalog,
		cache,
	);
	if (isAbsolute(name)) {
		const requested = await files.absolute(name);
		const matched = [...byQualified.values()].find(
			(entry) => entry.path === requested,
		);
		return matched ? { kind: "reference", skill, ...matched } : undefined;
	}
	const normalized = stripPathPrefix(normalizedPath(name), "./");
	const hasSkillPrefix =
		!preferQualified &&
		normalized.toLowerCase().startsWith(`${skill.name.toLowerCase()}/`);
	const skillRelative = hasSkillPrefix
		? normalized.slice(skill.name.length + 1)
		: normalized;
	const exactSkillRelative = withoutMarkdownSuffix(skillRelative);
	if (skillRelative.toLowerCase().startsWith("references/")) {
		const qualified = withoutMarkdownSuffix(
			`references/${skillRelative.slice("references/".length)}`,
		);
		const matched =
			byQualified.get(exactSkillRelative) ?? byQualified.get(qualified);
		return matched ? { kind: "reference", skill, ...matched } : undefined;
	}
	if (preferQualified || hasSkillPrefix) {
		const matched = byQualified.get(exactSkillRelative);
		if (matched) return { kind: "reference", skill, ...matched };
	}
	for (const candidate of referenceCandidates(name, skill)) {
		const matched = byShort.get(candidate) ?? byQualified.get(candidate);
		if (matched) return { kind: "reference", skill, ...matched };
	}
	return undefined;
}

async function mightContainReference(
	skill: CatalogSkill,
	name: string,
	files: SkillFiles,
): Promise<boolean> {
	const normalized = stripPathPrefix(normalizedPath(name), "./");
	const skillRelative = stripPathPrefix(normalized, `${skill.name}/`);
	if (!skillRelative || skillRelative.split("/").some((seg) => seg === ".."))
		return false;
	for (const stem of referenceCandidates(name, skill)) {
		for (const ext of [".md", ".MD", ".Md", ".mD"]) {
			const file = stem + ext;
			if (
				(await files.exists(await files.join(skill.directory, file))) ||
				(await files.exists(
					await files.join(skill.directory, "references", file),
				))
			) {
				return true;
			}
		}
	}
	return false;
}

function unknownReferenceForSkill(name: string, skill: CatalogSkill): never {
	throw new Error(
		`Unknown reference "${name}" for skill "${skill.name}". Use "read ${skill.name}" to inspect its reference paths`,
	);
}

async function resolveExplicitSelection(
	skills: CatalogSkill[],
	name: string,
	files: SkillFiles,
	catalog: ReferenceCatalog,
	cache: PackageFileCache,
): Promise<ReadSelection | undefined> {
	const normalized = stripPathPrefix(normalizedPath(name), "./");
	const lowered = normalized.toLowerCase();
	for (const skill of skills) {
		const prefix = `${skill.name.toLowerCase()}/`;
		if (!lowered.startsWith(prefix)) continue;
		const requested = normalized.slice(prefix.length);
		if (requested.toLowerCase() === "skill.md") return { kind: "skill", skill };
		const matched = await findReference(
			skill,
			requested,
			files,
			catalog,
			cache,
			true,
		);
		if (matched) return matched;
		const missingName = requested.toLowerCase().startsWith("references/")
			? requested.slice("references/".length)
			: requested;
		unknownReferenceForSkill(missingName, skill);
	}
	if (!isAbsolute(name)) return undefined;
	const requestedPath = await files.absolute(name);
	if (!(await files.exists(requestedPath))) return undefined;
	for (const skill of skills) {
		if (requestedPath === skill.path) return { kind: "skill", skill };
		if (!isWithin(skill.directory, requestedPath)) continue;
		const reference = await findReference(
			skill,
			requestedPath,
			files,
			catalog,
			cache,
		);
		if (reference) return reference;
	}
	return undefined;
}

async function resolvePrimarySelection(
	skills: CatalogSkill[],
	name: string,
	files: SkillFiles,
	catalog: ReferenceCatalog,
	cache: PackageFileCache,
): Promise<ReadSelection> {
	const direct = findSkillByName(skills, name);
	if (direct) return { kind: "skill", skill: direct };
	const explicit = await resolveExplicitSelection(
		skills,
		name,
		files,
		catalog,
		cache,
	);
	if (explicit) return explicit;
	throw new Error(
		`Unknown skill "${name}". Available: ${skills.map((skill) => skill.name).join(", ") || "none"}`,
	);
}

async function resolveAdditionalSelection(
	skills: CatalogSkill[],
	name: string,
	selectedSkill: CatalogSkill,
	files: SkillFiles,
	catalog: ReferenceCatalog,
	cache: PackageFileCache,
): Promise<ReadSelection> {
	const exactSkill = skills.find((skill) => skill.name === name);
	if (exactSkill) return { kind: "skill", skill: exactSkill };
	const normalized = stripPathPrefix(normalizedPath(name), "./").toLowerCase();
	const explicitSkillDoc = skills.find(
		(skill) => normalized === `${skill.name.toLowerCase()}/skill.md`,
	);
	if (explicitSkillDoc) return { kind: "skill", skill: explicitSkillDoc };
	const local = await findReference(selectedSkill, name, files, catalog, cache);
	if (local) return local;
	const explicit = await resolveExplicitSelection(
		skills,
		name,
		files,
		catalog,
		cache,
	);
	if (explicit) return explicit;
	if (!isAbsolute(name)) {
		const matches: (ReferenceEntry & {
			readonly kind: "reference";
			readonly skill: CatalogSkill;
		})[] = [];
		for (const skill of skills) {
			if (skill === selectedSkill) continue;
			if (
				!catalog.has(skill) &&
				!(await mightContainReference(skill, name, files))
			)
				continue;
			const reference = await findReference(skill, name, files, catalog, cache);
			if (reference) matches.push(reference);
		}
		if (matches.length === 1 && matches[0]) return matches[0];
		if (matches.length > 1) {
			throw new Error(
				`Ambiguous reference "${name}". Use one of: ${matches
					.map((m) => `${m.skill.name}/${m.qualified}`)
					.join(", ")}`,
			);
		}
	}
	throw new Error(
		`Unknown skill or reference "${name}". Use "list" for skill names or "read <skill>" to inspect reference paths`,
	);
}

function deduplicateSelections(selections: ReadSelection[]): ReadSelection[] {
	const seen = new Set<string>();
	return selections.filter((selection) => {
		const path =
			selection.kind === "skill" ? selection.skill.path : selection.path;
		if (seen.has(path)) return false;
		seen.add(path);
		return true;
	});
}

/** Read one or more skills and/or scoped Markdown references with inventory and read receipts. */
export async function readSkillPackage(
	skills: CatalogSkill[],
	name: string,
	selectors: string[],
	files: SkillFiles,
): Promise<SkillReadOutput> {
	const catalog: ReferenceCatalog = new Map();
	const cache: PackageFileCache = new Map();
	const primary = await resolvePrimarySelection(
		skills,
		name,
		files,
		catalog,
		cache,
	);
	let selectedSkill = primary.skill;
	const additional: ReadSelection[] = [];
	for (const selector of selectors) {
		if (await isOwnSkillDocument(selector, selectedSkill, files)) continue;
		const selection = await resolveAdditionalSelection(
			skills,
			selector,
			selectedSkill,
			files,
			catalog,
			cache,
		);
		additional.push(selection);
		if (selection.kind === "skill") selectedSkill = selection.skill;
	}
	const selections = deduplicateSelections(
		primary.kind === "skill" &&
			additional.length > 0 &&
			additional.every((s) => s.kind === "reference")
			? additional
			: [primary, ...additional],
	);
	const referencesOnly = selections.every((s) => s.kind === "reference");
	const oneSkill = new Set(selections.map((s) => s.skill.name)).size === 1;
	const uniqueShortRefs =
		referencesOnly &&
		new Set(selections.map((s) => (s.kind === "reference" ? s.reference : "")))
			.size === selections.length;

	const result: SkillReadOutput = { output: "", reads: [] };
	const sources: string[] = [];
	for (const selection of selections) {
		if (result.reads.length) result.output += "\n\n";
		const { skill, kind } = selection;
		const path = kind === "skill" ? skill.path : selection.path;
		const body =
			kind === "skill"
				? (skill.body ??
					parseSkillDocument(await files.text(path), skill.packageName).body)
				: (await files.text(path)).trim();
		if (kind === "skill") validateSkill({ ...skill, body });
		if (selections.length > 1) {
			const label =
				kind === "skill"
					? skill.name
					: referencesOnly && oneSkill
						? uniqueShortRefs
							? selection.reference
							: selection.qualified
						: `${skill.name}/${selection.qualified}`;
			result.output += `--- ${label} ---\n`;
		}
		const start = Buffer.byteLength(result.output);
		result.output += body;
		result.reads.push({
			read: { name: skill.name, skillPath: skill.path, path, kind },
			start,
			end: Buffer.byteLength(result.output),
		});
		if (kind === "skill") {
			const pkgPaths = await getPackageFiles(skill, files, cache);
			result.output += `\n\n---\nSkill paths (${pkgPaths.length}):\n${pkgPaths.map((p) => `- ${p}`).join("\n")}`;
		} else {
			sources.push(`- ${path}`);
		}
	}
	if (sources.length)
		result.output += `\n\n---\nSources:\n${sources.join("\n")}`;
	return result;
}
