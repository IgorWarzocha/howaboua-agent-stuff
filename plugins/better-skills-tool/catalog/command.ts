import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { formatSkillList, runSkillCommands } from "../shared/command.ts";
import type { SkillFiles } from "../shared/skill-files.ts";
import { readSkillPackage } from "../shared/skill-package.ts";
import type { ExternalSkillEntry } from "../shared/roam-skills/providers.ts";
import { SKILLS_USAGE, REFERENCE_USAGE } from "../shared/tool-copy.ts";
import type { FileSkill } from "./discovery.ts";
import { onePerName, type RoamSkill } from "./packages.ts";
import { descriptionsOf } from "./roam.ts";
import { catalogResolver } from "./selectors.ts";

export async function runCatalog(
	command: string | undefined,
	files: SkillFiles | undefined,
	fileSkills: FileSkill[],
	roamSkills: RoamSkill[],
	external: readonly ExternalSkillEntry[],
	env: ExecutionEnv | undefined,
	context: Context,
) {
	const { roam: docs, files: skills } = onePerName(fileSkills, roamSkills);
	const listed = docs.filter(({ shadowed }) => !shadowed);
	const fileNames = new Set(skills.map((s) => s.name));
	const taken = new Set([...fileNames, ...listed.map(({ name }) => name)]);
	const providers = external.map((entry) => ({
		...entry,
		// The nearest skill keeps the bare name.
		selector:
			taken.has(entry.name) ||
			external.some((e) => e !== entry && e.name === entry.name)
				? entry.source + ":" + entry.name
				: entry.name,
	}));
	async function list(categories: string[]) {
		const descriptions = await descriptionsOf(listed, context);
		return formatSkillList(
			[
				...skills.map(({ name, description, category }) => ({
					name,
					description,
					// What discovery calls a project's skills. No category of theirs.
					category: category === "session" ? undefined : category,
				})),
				...listed.map(({ selector, id, title, category }) => ({
					name: selector,
					description: descriptions.get(id) || title,
					category,
				})),
				...providers.map(({ selector, description, loadHint }) => ({
					name: selector,
					description: description.trim() + " Load with " + loadHint,
					category: undefined,
				})),
			].sort(
				(a, b) =>
					(a.category ?? "").localeCompare(b.category ?? "") ||
					a.name.localeCompare(b.name),
			),
			categories,
		);
	}

	return runSkillCommands(command, async (request) => {
		context.abortSignal?.throwIfAborted();
		files?.check();
		if (request.action !== "read") {
			const discovery = request.action === "discover";
			const prefix = discovery
				? "command: " +
					SKILLS_USAGE +
					"\nSeparate full commands with semicolons. "
				: "";
			return {
				output:
					prefix +
					REFERENCE_USAGE +
					"\n\n" +
					(await list(discovery ? [] : request.categories)),
				reads: [],
			};
		}
		return readSkillPackage(
			skills,
			request.name,
			request.selectors,
			files,
			catalogResolver(docs, providers, fileNames, { env, context }),
		);
	});
}
