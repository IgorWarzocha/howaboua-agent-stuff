import { Buffer } from "node:buffer";
import type { CatalogSkill } from "./discovery.ts";
import { validateSkill } from "./skill-validation.ts";
import { isAbsolute, isWithin, type SkillFiles } from "./skill-files.ts";
import {
	inventory,
	type ReferenceEntry,
	type PackageFileCache,
} from "./skill-inventory.ts";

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

type ReferenceSelection = ReferenceEntry & {
	readonly kind: "reference";
	readonly skill: CatalogSkill;
};
type HostSelection = {
	kind: "host";
	packagePart?: "skill" | "reference";
	load: () => Promise<string>;
};
type ReadSelection =
	| { readonly kind: "skill"; readonly skill: CatalogSkill }
	| ReferenceSelection;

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

async function findReference(
	skill: CatalogSkill,
	name: string,
	files: SkillFiles,
	cache: PackageFileCache,
	preferQualified = false,
): Promise<ReferenceSelection | undefined> {
	const { byQualified, byShort } = await inventory(skill, files, cache);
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
	cache: PackageFileCache,
): Promise<ReadSelection | undefined> {
	const normalized = stripPathPrefix(normalizedPath(name), "./");
	const lowered = normalized.toLowerCase();
	for (const skill of skills) {
		const prefix = `${skill.name.toLowerCase()}/`;
		if (!lowered.startsWith(prefix)) continue;
		const requested = normalized.slice(prefix.length);
		if (requested.toLowerCase() === "skill.md") return { kind: "skill", skill };
		const matched = await findReference(skill, requested, files, cache, true);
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
		const reference = await findReference(skill, requestedPath, files, cache);
		if (reference) return reference;
	}
	return undefined;
}

async function resolvePrimarySelection(
	skills: CatalogSkill[],
	name: string,
	files: SkillFiles,
	cache: PackageFileCache,
): Promise<ReadSelection> {
	const direct = findSkillByName(skills, name);
	if (direct) return { kind: "skill", skill: direct };
	const explicit = await resolveExplicitSelection(skills, name, files, cache);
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
	cache: PackageFileCache,
): Promise<ReadSelection | undefined> {
	const exactSkill = skills.find((skill) => skill.name === name);
	if (exactSkill) return { kind: "skill", skill: exactSkill };
	const normalized = stripPathPrefix(normalizedPath(name), "./").toLowerCase();
	const explicitSkillDoc = skills.find(
		(skill) => normalized === `${skill.name.toLowerCase()}/skill.md`,
	);
	if (explicitSkillDoc) return { kind: "skill", skill: explicitSkillDoc };
	const local = await findReference(selectedSkill, name, files, cache);
	if (local) return local;
	const explicit = await resolveExplicitSelection(skills, name, files, cache);
	if (explicit) return explicit;
	if (!isAbsolute(name)) {
		const matches: ReferenceSelection[] = [];
		for (const skill of skills) {
			if (skill === selectedSkill) continue;
			if (
				!cache.has(skill) &&
				!(await mightContainReference(skill, name, files))
			)
				continue;
			const reference = await findReference(skill, name, files, cache);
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
}

type Selection = ReadSelection | HostSelection;

function packagePart(selection: Selection) {
	return selection.kind === "host" ? selection.packagePart : selection.kind;
}

function deduplicateSelections(selections: Selection[]): Selection[] {
	const seen = new Set<string>();
	return selections.filter((selection) => {
		if (selection.kind === "host") return true;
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
	files: SkillFiles | undefined,
	resolveHost?: (token: string, scoped: boolean) => HostSelection | string,
): Promise<SkillReadOutput> {
	const cache: PackageFileCache = new Map();
	let selectedSkill: CatalogSkill | undefined;
	const requested: Selection[] = [];
	for (const token of [name, ...selectors]) {
		const target = resolveHost?.(token, !!selectedSkill) ?? token;
		if (typeof target !== "string") {
			if (target.packagePart) selectedSkill = undefined;
			requested.push(target);
			continue;
		}
		if (!files) throw new Error("Skill unavailable. List skills again.");
		if (
			selectedSkill &&
			(await isOwnSkillDocument(target, selectedSkill, files))
		)
			continue;
		const selection: ReadSelection | undefined = selectedSkill
			? await resolveAdditionalSelection(
					skills,
					target,
					selectedSkill,
					files,
					cache,
				)
			: await resolvePrimarySelection(skills, target, files, cache);
		if (!selection) {
			// Bare host names yield to package references, including ambiguous ones.
			const fallback = resolveHost?.(token, false);
			if (fallback && typeof fallback !== "string") {
				if (fallback.packagePart) selectedSkill = undefined;
				requested.push(fallback);
				continue;
			}
			throw new Error(
				`Unknown skill or reference "${target}". Use "list" for skill names or "read <skill>" to inspect reference paths`,
			);
		}
		requested.push(selection);
		if (!selectedSkill || selection.kind === "skill")
			selectedSkill = selection.skill;
	}
	const [primary, ...additional] = requested;
	const referencesOnly =
		primary &&
		packagePart(primary) === "skill" &&
		additional.length > 0 &&
		additional.every((s) => packagePart(s) === "reference");
	const selections = deduplicateSelections(
		referencesOnly ? additional : requested,
	);
	return formatSelections(selections, files, cache);
}

async function formatSelections(
	selections: Selection[],
	files: SkillFiles | undefined,
	cache: PackageFileCache,
): Promise<SkillReadOutput> {
	const referencesOnly = selections.every((s) => s.kind === "reference");
	const oneSkill =
		referencesOnly && new Set(selections.map((s) => s.skill.name)).size === 1;
	const uniqueShortRefs =
		referencesOnly &&
		new Set(selections.map((s) => (s.kind === "reference" ? s.reference : "")))
			.size === selections.length;

	const result: SkillReadOutput = { output: "", reads: [] };
	const sources: string[] = [];
	for (const [index, selection] of selections.entries()) {
		if (index) result.output += "\n\n";
		if (selection.kind === "host") {
			result.output += await selection.load();
			continue;
		}
		if (!files) throw new Error("Skill unavailable. List skills again.");
		const { skill, kind } = selection;
		const path = kind === "skill" ? skill.path : selection.path;
		const body =
			kind === "skill"
				? (skill.body ?? (await files.document(path, skill.packageName)).body)
				: (await files.text(selection.canonical)).trim();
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
			const { paths: pkgPaths } = await inventory(skill, files, cache);
			result.output += `\n\n---\nSkill paths (${pkgPaths.length}):\n${pkgPaths.map((p) => `- ${p}`).join("\n")}`;
		} else {
			sources.push(`- ${path}`);
		}
	}
	if (sources.length)
		result.output += `\n\n---\nSources:\n${sources.join("\n")}`;
	return result;
}
