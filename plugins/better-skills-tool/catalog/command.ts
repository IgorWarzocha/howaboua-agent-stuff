import type { Context } from "@earendil-works/pi-roam/v1";
import { formatSkillList, runSkillCommands } from "../shared/command.ts";
import type { CatalogSkill } from "../shared/discovery.ts";
import type { SkillFiles } from "../shared/skill-files.ts";
import { readSkillPackage } from "../shared/skill-package.ts";
import type { ExternalSkillEntry } from "../shared/roam-skills/providers.ts";
import { SKILLS_USAGE, REFERENCE_USAGE } from "../shared/tool-copy.ts";
import type { DocumentSkill } from "./documents.ts";
import { catalogResolver, documentSelectors } from "./selectors.ts";

export async function runCatalog(
	command: string | undefined,
	files: SkillFiles | undefined,
	skills: CatalogSkill[],
	documents: DocumentSkill[],
	external: readonly ExternalSkillEntry[],
	context: Context,
) {
	const docs = documentSelectors(documents);
	const fileNames = new Set(skills.map((s) => s.name));
	const providers = external.map((entry) => ({
		...entry,
		selector: entry.source + ":" + entry.name,
	}));
	function list(categories: string[]) {
		const all = !categories.length;
		const sections: string[] = [];
		const selected = categories.filter(
			(c) =>
				skills.some((s) => s.category === c) ||
				(c !== "roam" && c !== "external"),
		);
		if (selected.length || (all && skills.length)) {
			const catalog = formatSkillList(skills, selected);
			sections.push(
				docs.length ? "# FILES (file:<name>)\n" + catalog : catalog,
			);
		}
		if (docs.length && (all || categories.includes("roam"))) {
			sections.push(
				[
					"# ROAM",
					...docs.map(
						(d) =>
							"- " +
							d.selector +
							" (" +
							d.scope +
							"): " +
							d.title.replace(/\s+/gu, " "),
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
					list(discovery ? [] : request.categories),
				reads: [],
			};
		}
		return readSkillPackage(
			skills,
			request.name,
			request.selectors,
			files,
			catalogResolver(docs, providers, fileNames, context),
		);
	});
}
