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
	const providers = external.map((entry) => ({
		...entry,
		selector: entry.source + ":" + entry.name,
	}));
	async function list(categories: string[]) {
		const all = !categories.length;
		const descriptions = await descriptionsOf(listed, context);
		const sections: string[] = [];
		const byCategory = new Map<string, typeof listed>();
		for (const doc of listed) {
			const key = doc.category ?? "";
			const group = byCategory.get(key) ?? [];
			group.push(doc);
			byCategory.set(key, group);
		}
		const fileCategories = new Set(
			skills.flatMap((s) => (s.category ? [s.category] : [])),
		);
		const available = new Set([
			...fileCategories,
			...byCategory.keys(),
			"roam",
			"external",
		]);
		const unknown = categories.filter((c) => !available.has(c));
		if (unknown.length)
			throw new Error(
				`Unknown categor${unknown.length === 1 ? "y" : "ies"}: ${unknown.join(", ")}. Available: ${[...available].filter(Boolean).sort().join(", ")}`,
			);
		const selected = categories.filter((c) => fileCategories.has(c));
		if (selected.length || (all && skills.length)) {
			const catalog = formatSkillList(skills, selected);
			sections.push(
				listed.length ? "# FILES (file:<name>)\n" + catalog : catalog,
			);
		}
		for (const [category, group] of [...byCategory].sort(([a], [b]) =>
			a.localeCompare(b),
		)) {
			if (
				!all &&
				!categories.includes("roam") &&
				!categories.includes(category)
			)
				continue;
			sections.push(
				[
					category ? "# ROAM · " + category : "# ROAM",
					...group.map(
						(d) =>
							"- " +
							d.selector +
							" (" +
							d.scope +
							"): " +
							(descriptions.get(d.id) || d.title).replace(/\s+/gu, " "),
					),
				].join("\n"),
			);
		}
		if (providers.length && (all || categories.includes("external"))) {
			sections.push(
				[
					"# EXTERNAL",
					...providers.map(
						(s) =>
							"- " +
							s.selector +
							": " +
							s.description.replace(/\s+/gu, " ").trim() +
							" — load via " +
							s.loadHint,
					),
				].join("\n"),
			);
		}
		return sections.join("\n\n") || "No skills available.";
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
