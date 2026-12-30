import type { Context } from "@earendil-works/pi-roam/v1";
import { formatSkillList, runSkillCommands } from "../shared/command.ts";
import type { CatalogSkill } from "../shared/discovery.ts";
import type { SkillFiles } from "../shared/skill-files.ts";
import { readSkillPackage } from "../shared/skill-package.ts";
import type { ExternalSkillEntry } from "../shared/roam-skills/providers.ts";
import { SKILLS_USAGE, REFERENCE_USAGE } from "../shared/tool-copy.ts";
import { type DocumentSkill, readDocument } from "./documents.ts";

function documentsWithSelectors(documents: DocumentSkill[]) {
	const seen = new Set<string>(),
		duplicates = new Set<string>();
	for (const { name } of documents) {
		if (seen.has(name)) duplicates.add(name);
		seen.add(name);
	}
	return documents.map((doc) => ({
		...doc,
		selector:
			"roam:" + doc.name + (duplicates.has(doc.name) ? "@" + doc.id : ""),
	}));
}

export async function runCatalog(
	command: string | undefined,
	files: SkillFiles | undefined,
	skills: CatalogSkill[],
	documents: DocumentSkill[],
	external: readonly ExternalSkillEntry[],
	context: Context,
) {
	const docs = documentsWithSelectors(documents);
	const fileNames = new Set(skills.map((s) => s.name));
	const providers = external.map((entry) => ({
		...entry,
		selector: entry.source + ":" + entry.name,
	}));
	function resolve(token: string) {
		if (token.startsWith("file:")) return { file: token.slice(5) };
		const matches = token.startsWith("roam:")
			? docs.filter(
					(d) =>
						token === "roam:" + d.name ||
						token === "roam:" + d.name + "@" + d.id,
				)
			: [...docs, ...providers].filter(
					(s) => s.selector === token || s.name === token,
				);
		const options = matches.map((s) => s.selector);
		if (fileNames.has(token)) options.unshift("file:" + token);
		if (options.length > 1)
			throw new Error("Choose a source: " + options.join(", "));
		const match = matches[0];
		if (!match) {
			if (token.startsWith("roam:"))
				throw new Error("Roam skill unavailable. List skills again.");
			return { file: token };
		}
		return { match };
	}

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
						(d) => "- " + d.selector + ": " + d.title.replace(/\s+/gu, " "),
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
		const first = resolve(request.name);
		if (first.match) {
			const item = first.match;
			if (request.selectors.length)
				throw new Error(
					"Use separate commands: read " +
						item.selector +
						"; read <other-skill>",
				);
			if ("loadHint" in item)
				return {
					output:
						"External skill " +
						item.selector +
						" must be loaded through its provider so approval gates are preserved:\n" +
						item.loadHint,
					reads: [],
				};
			const markdown = await readDocument(item, context);
			return {
				output: "--- " + item.selector + " ---\n" + markdown,
				reads: [],
			};
		}
		if (!files) throw new Error("Skill unavailable. List skills again.");
		// Only the primary name chooses a source. Secondary tokens belong to the file package.
		const selectors = request.selectors.map((selector) =>
			selector.replace(/^file:/u, ""),
		);
		return readSkillPackage(skills, first.file, selectors, files);
	});
}
