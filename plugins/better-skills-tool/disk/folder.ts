// Moves a skill between Roam and a folder of files.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import type { EnvironmentSkills } from "../catalog/environment.ts";
import { visibleEntries } from "../shared/skill-files.ts";
import { writeSkillFolder } from "../skills/folder.ts";
import {
	DESCRIPTION_MAX,
	FILES_MAX,
	type SkillContent,
	type SkillFile,
	TEXT_MAX,
} from "../skills/kind.ts";
import { skillName } from "../skills/name.ts";

const PATH = /^[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/u;

/** A NUL or a replacement character means the file wasn't text. */
const isText = (text: string) =>
	text.length <= TEXT_MAX && !text.includes("\0") && !text.includes("\uFFFD");

export async function readSkillFolder(files: EnvironmentSkills, path: string) {
	const { body, frontmatter } = await files.document(path, path);
	const found: SkillFile[] = [];
	const left: string[] = [];
	async function visit(directory: string, prefix: string): Promise<void> {
		for (const entry of await visibleEntries(files, directory)) {
			const at = prefix + entry.name;
			if (
				at === "SKILL.md" ||
				["node_modules", "__pycache__"].includes(entry.name)
			)
				continue;
			const target = await files.join(directory, entry.name);
			const kind = await files.kind(entry, target);
			if (kind === "directory") {
				// A linked folder can lead anywhere, itself included.
				if (entry.kind === "symlink") left.push(at);
				else await visit(target, at + "/");
				continue;
			}
			if (kind !== "file") continue;
			const text =
				found.length < FILES_MAX && at.length <= 200 && PATH.test(at)
					? await files.text(target).catch(() => undefined)
					: undefined;
			if (text !== undefined && isText(text))
				found.push({ path: at, content: text });
			else left.push(at);
		}
	}
	// A loose Markdown file has no folder of its own.
	if (/[\\/]SKILL\.md$/u.test(path))
		await visit(await files.join(path, ".."), "");
	const content: SkillContent = {
		markdown: body.trim(),
		description: (frontmatter.description ?? "").slice(0, DESCRIPTION_MAX),
		category: "",
		files: found,
	};
	return { content, left };
}

/** `.agents/skills` is what most agents read. Claude Code reads its own folder, so it gets a link. */
export async function writeToRepository(
	env: ExecutionEnv,
	folder: string,
	title: string,
	content: SkillContent,
	replace: boolean,
	context: Context,
) {
	const name = skillName(title);
	const join = async (...parts: string[]) => {
		const joined = await env.joinPath([folder, ...parts], context);
		if (!joined.ok) throw joined.error;
		return joined.value;
	};
	const there = async (path: string) => {
		const found = await env.exists(path, context);
		if (!found.ok) throw found.error;
		return found.value;
	};
	const real = async (path: string) => {
		const found = await env.canonicalPath(path, context);
		if (!found.ok) throw found.error;
		return found.value;
	};
	const directory = await join(".agents", "skills", name);
	const claude = await join(".claude", "skills", name);
	const inAgents = await there(directory);
	const inClaude = await there(claude);
	// Its own folder there, or a link to the one in `.agents`.
	const separate =
		inAgents && inClaude && (await real(claude)) !== (await real(directory));
	if ((inAgents || inClaude) && !replace)
		return { path: inAgents ? directory : claude, written: false };
	// Whichever is there holds the whole skill, so the other becomes the link.
	const [home, other] =
		inClaude && !inAgents ? [claude, ".agents"] : [directory, ".claude"];
	await writeSkillFolder(env, home, title, content, context);
	if (separate) await writeSkillFolder(env, claude, title, content, context);
	const linkAt = await join(other, "skills", name);
	if (!(await there(linkAt))) {
		const parent = await env.createDir(
			await join(other, "skills"),
			{ recursive: true },
			context,
		);
		if (!parent.ok) throw parent.error;
		const from = other === ".claude" ? ".agents" : ".claude";
		// The name is letters, numbers and hyphens, the folder is the working directory.
		const linked = await env.exec(
			`ln -s '../../${from}/skills/${name}' '${other}/skills/${name}'`,
			{ cwd: folder, timeout: 5_000 },
			context,
		);
		// No links there (Windows): a copy does the same job.
		if (!linked.ok || linked.value.exitCode !== 0)
			await writeSkillFolder(env, linkAt, title, content, context);
	}
	return { path: home, written: true };
}
