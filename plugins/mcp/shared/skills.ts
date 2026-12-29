// Skills a server publishes (the Skills extension). Every file is checked against the skill's entry before
// use, and an approval holds for exactly the files it was given for.
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { parse as parseYaml } from "yaml";
import type { McpConnection } from "./connection.ts";
import { isObject, type JsonObject, SKILLS_EXTENSION } from "./protocol.ts";

const MAX_FILES = 512;
const MAX_BYTES = 16 * 1024 * 1024;

interface SkillFile {
	readonly uri: string;
	readonly digest: string;
	readonly size: number;
}

export interface Skill {
	readonly uri: string;
	readonly name: string;
	readonly description: string;
	readonly frontmatter: JsonObject;
	/** `dynamic`: made on request, so nothing can be checked. */
	readonly files: readonly SkillFile[] | "dynamic";
}

export interface SkillContent {
	readonly uri: string;
	readonly mimeType?: string;
	readonly bytes: Uint8Array;
	/** Undefined for a file that isn't text. */
	readonly text?: string;
}

/** The folder of a skill, without a trailing slash. */
export const skillRoot = (uri: string) => uri.slice(0, uri.lastIndexOf("/"));

function invalid(uri: string, why: string): Error {
	return new Error(`Can't use the skill ${uri}: ${why}`);
}

function readSkill(value: unknown): Skill {
	if (!isObject(value) || typeof value["uri"] !== "string")
		throw new Error("The server sent an invalid skill");
	const { uri, frontmatter, resources } = value;
	if (
		!uri.endsWith("/SKILL.md") ||
		!isObject(frontmatter) ||
		typeof frontmatter["name"] !== "string" ||
		typeof frontmatter["description"] !== "string"
	)
		throw invalid(uri, "its entry is incomplete");
	const root = skillRoot(uri);
	const { name, description } = frontmatter;
	if (root.slice(root.lastIndexOf("/") + 1) !== name)
		throw invalid(uri, "its name doesn't match its address");
	if (resources === "dynamic")
		return { uri, name, description, frontmatter, files: "dynamic" };
	if (!Array.isArray(resources))
		throw invalid(uri, "its entry doesn't list its files");
	const files = resources.map((file: unknown): SkillFile => {
		if (
			!isObject(file) ||
			typeof file["uri"] !== "string" ||
			typeof file["digest"] !== "string" ||
			!/^sha256:[0-9a-f]{64}$/.test(file["digest"]) ||
			typeof file["size"] !== "number" ||
			!Number.isSafeInteger(file["size"]) ||
			file["size"] < 0
		)
			throw invalid(uri, "its file list is invalid");
		if (
			!file["uri"].startsWith(root + "/") ||
			file["uri"].split("/").includes("..")
		)
			throw invalid(uri, "it lists a file outside its folder");
		return { uri: file["uri"], digest: file["digest"], size: file["size"] };
	});
	if (new Set(files.map((file) => file.uri)).size !== files.length)
		throw invalid(uri, "it lists a file twice");
	if (!files.some((file) => file.uri === uri))
		throw invalid(uri, "its file list leaves out SKILL.md");
	if (files.length > MAX_FILES)
		throw invalid(uri, `it has more than ${MAX_FILES} files`);
	if (files.reduce((sum, file) => sum + file.size, 0) > MAX_BYTES)
		throw invalid(uri, "it is larger than 16 MB");
	return { uri, name, description, frontmatter, files };
}

/** The skills a server lists. It may serve more: a skill named by its address is read with `getSkill`. */
export async function listSkills(
	connection: McpConnection,
	signal?: AbortSignal,
): Promise<Skill[]> {
	if (!connection.extension(SKILLS_EXTENSION)) return [];
	const listed = await connection.list(
		"skills/list",
		"skills",
		signal ? { signal } : {},
	);
	return listed.flatMap((value) => {
		try {
			return [readSkill(value)];
		} catch {
			return [];
		}
	});
}

export async function getSkill(
	connection: McpConnection,
	uri: string,
	signal?: AbortSignal,
): Promise<Skill> {
	if (!connection.extension(SKILLS_EXTENSION))
		throw new Error(`${connection.server} offers no skills`);
	const result = await connection.request(
		"skills/get",
		{ uri },
		signal ? { signal } : {},
	);
	const skill = readSkill(result["skill"]);
	if (skill.uri !== uri) throw invalid(uri, "the server sent another skill");
	return skill;
}

/** Changes with the skill's files; undefined for a skill whose files can't be pinned down. */
export function skillVersion(skill: Skill): string | undefined {
	if (skill.files === "dynamic") return undefined;
	const files = skill.files
		.map(({ uri, digest }) => [uri, digest])
		.sort(([a = ""], [b = ""]) => (a < b ? -1 : a > b ? 1 : 0));
	return createHash("sha256").update(JSON.stringify(files)).digest("hex");
}

/** Reads one of the skill's files and checks it against the skill's entry. */
export async function readSkillFile(
	connection: McpConnection,
	skill: Skill,
	uri: string,
	signal?: AbortSignal,
): Promise<SkillContent> {
	const root = skillRoot(skill.uri);
	const entry =
		skill.files === "dynamic"
			? undefined
			: skill.files.find((file) => file.uri === uri);
	if (
		!uri.startsWith(root + "/") ||
		uri.split("/").includes("..") ||
		(skill.files !== "dynamic" && !entry)
	)
		throw new Error(`${uri} isn't a file of the skill ${skill.name}`);
	const result = await connection.request(
		"resources/read",
		{ uri },
		signal ? { signal } : {},
	);
	const { contents } = result;
	const file: unknown = Array.isArray(contents) ? contents[0] : undefined;
	if (!isObject(file)) throw invalid(skill.uri, `${uri} is empty`);
	const { text, blob, mimeType } = file;
	const bytes =
		typeof text === "string"
			? new TextEncoder().encode(text)
			: typeof blob === "string"
				? new Uint8Array(Buffer.from(blob, "base64"))
				: undefined;
	if (!bytes) throw invalid(skill.uri, `${uri} has no content`);
	if (entry) {
		const digest = "sha256:" + createHash("sha256").update(bytes).digest("hex");
		if (bytes.length !== entry.size || digest !== entry.digest)
			throw new SkillChanged(skill, uri);
	} else if (bytes.length > MAX_BYTES)
		throw invalid(skill.uri, "it is larger than 16 MB");
	return {
		uri,
		...(typeof mimeType === "string" ? { mimeType } : {}),
		bytes,
		...decode(bytes),
	};
}

function decode(bytes: Uint8Array): { text?: string } {
	try {
		return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
	} catch {
		return {};
	}
}

/** A file no longer matches the entry: the skill was updated, or its content altered on the way. */
class SkillChanged extends Error {
	constructor(skill: Skill, uri: string) {
		super(
			`${uri} doesn't match the skill ${skill.name} as it was loaded. Load the skill again.`,
		);
		this.name = "SkillChanged";
	}
}

/** The skill's SKILL.md, whose frontmatter must say what its entry said. */
export async function readSkillInstructions(
	connection: McpConnection,
	skill: Skill,
	signal?: AbortSignal,
): Promise<string> {
	const { text } = await readSkillFile(connection, skill, skill.uri, signal);
	const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(
		text ?? "",
	);
	if (text === undefined || !match)
		throw invalid(skill.uri, "SKILL.md has no frontmatter");
	const frontmatter: unknown = JSON.parse(
		JSON.stringify(parseYaml(match[1] ?? "") ?? null),
	);
	if (!isDeepStrictEqual(frontmatter, skill.frontmatter))
		throw invalid(skill.uri, "SKILL.md says something else than its entry");
	return text;
}
