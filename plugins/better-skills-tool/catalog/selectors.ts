// Which skill, reference or provider a name in a command means.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import type { ExternalSkillEntry } from "../shared/roam-skills/providers.ts";
import { placeSkill } from "../skills/folder.ts";
import { resolveEnvHome } from "./environment.ts";
import {
	type DocumentReference,
	type DocumentSkill,
	type NativeSkill,
	type SelectableSkill,
	skillFile,
} from "./packages.ts";
import { readPage, readSkill } from "./roam.ts";

type Machine = { env: ExecutionEnv | undefined; context: Context };

function pageReferencePath(ref: DocumentReference, refs: DocumentReference[]) {
	const duplicate = refs.some((r) => r.id !== ref.id && r.path === ref.path);
	return "references/" + ref.path + (duplicate ? "@" + ref.id : "");
}

const heading = (selector: string, path = "") =>
	"--- " + selector + (path && "/" + path) + " ---\n";

const missingReference = (selector: string) =>
	new Error("Reference unavailable. Read " + selector + " to list references.");

function pageSelection(
	skill: DocumentSkill & SelectableSkill,
	context: Context,
	path?: string,
) {
	let reference: DocumentReference | undefined;
	if (path !== undefined) {
		const short = path.replace(/^references\//u, "").replace(/\.md$/iu, "");
		const matches = skill.references.filter(
			(r) => short === r.path || short === r.path + "@" + r.id,
		);
		if (matches.length > 1)
			throw new Error(
				"Choose a reference: " +
					matches
						.map((r) => skill.selector + "/" + pageReferencePath(r, matches))
						.join(", "),
			);
		reference = matches[0];
		if (!reference) throw missingReference(skill.selector);
	}
	return {
		kind: "host" as const,
		packagePart: reference ? ("reference" as const) : ("skill" as const),
		async load() {
			context.abortSignal?.throwIfAborted();
			const { markdown, references } = await readPage(
				skill,
				context,
				reference,
			);
			if (reference)
				return (
					heading(skill.selector, pageReferencePath(reference, references)) +
					markdown
				);
			const inventory = references.length
				? "\n\nReferences:\n" +
					references
						.map((r) => "- " + pageReferencePath(r, references))
						.join("\n")
				: "";
			return heading(skill.selector) + markdown + inventory;
		},
	};
}

/** Scripts need a folder on the agent's machine. References are read from Roam. */
async function whereFilesAre(
	skill: NativeSkill,
	content: Awaited<ReturnType<typeof readSkill>>,
	{ env, context }: Machine,
) {
	const list = "\n" + skill.files.map((file) => "- " + file).join("\n");
	if (skill.files.every((file) => file.endsWith(".md")))
		return "References:" + list;
	const home = env && (await resolveEnvHome(env, context));
	if (!env || !home)
		return "Files (you have no machine here, so scripts can't run):" + list;
	try {
		const folder = await placeSkill(env, home, skill.title, content, context);
		return "Files, copied to " + folder + ":" + list;
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		return (
			"Files (couldn't be copied to your machine, so scripts can't run: " +
			(error instanceof Error ? error.message : String(error)) +
			"):" +
			list
		);
	}
}

function skillSelection(
	skill: NativeSkill & SelectableSkill,
	machine: Machine,
	path?: string,
) {
	const file = path === undefined ? undefined : skillFile(skill, path);
	if (path !== undefined && !file) throw missingReference(skill.selector);
	return {
		kind: "host" as const,
		packagePart: file ? ("reference" as const) : ("skill" as const),
		async load() {
			machine.context.abortSignal?.throwIfAborted();
			const content = await readSkill(skill, machine.context);
			if (file) {
				const found = content.files.find((f) => f.path === file);
				if (!found) throw missingReference(skill.selector);
				return heading(skill.selector, file) + found.content;
			}
			return (
				heading(skill.selector) +
				content.markdown +
				"\n\n---\nSkill id: " +
				skill.id +
				(skill.files.length
					? "\n" + (await whereFilesAre(skill, content, machine))
					: "")
			);
		},
	};
}

const select = (skill: SelectableSkill, machine: Machine, path?: string) =>
	skill.kind === "page"
		? pageSelection(skill, machine.context, path)
		: skillSelection(skill, machine, path);

const hasReference = (skill: SelectableSkill, token: string) =>
	skill.kind === "skill"
		? !!skillFile(skill, token)
		: skill.references.some(
				(r) =>
					r.path === token.replace(/\.md$/iu, "") ||
					r.path + "@" + r.id === token,
			);

export function catalogResolver(
	skills: SelectableSkill[],
	providers: (ExternalSkillEntry & { selector: string })[],
	fileNames: Set<string>,
	machine: Machine,
) {
	let active: SelectableSkill | undefined;
	return (token: string, scoped: boolean) => {
		if (token.startsWith("file:")) {
			active = undefined;
			return token.slice(5);
		}
		if (scoped && !token.includes(":") && !fileNames.has(token)) return token;
		if (
			active &&
			!token.includes(":") &&
			!fileNames.has(token) &&
			(token.startsWith("references/") || hasReference(active, token))
		)
			return select(active, machine, token);

		const slash = token.indexOf("/");
		const name = slash < 0 ? token : token.slice(0, slash);
		const native = skills.filter(
			(d) =>
				name === "roam:" + d.name + "@" + d.id ||
				(!d.shadowed && (name === "roam:" + d.name || name === d.name)),
		);
		const matches = [
			...native,
			...providers.filter((s) => s.selector === token || s.name === token),
		];
		const options = matches.map((s) => s.selector);
		if (fileNames.has(name) && (slash < 0 || native.length))
			options.unshift("file:" + name);
		if (options.length > 1)
			throw new Error("Choose a source: " + options.join(", "));
		const match = matches[0];
		if (!match) {
			if (token.startsWith("roam:"))
				throw new Error("Roam skill unavailable. List skills again.");
			active = undefined;
			return token;
		}
		if ("loadHint" in match)
			return {
				kind: "host" as const,
				async load() {
					machine.context.abortSignal?.throwIfAborted();
					return (
						"External skill " +
						match.selector +
						" must be loaded through its provider so approval gates are preserved:\n" +
						match.loadHint
					);
				},
			};
		active = match;
		return select(
			match,
			machine,
			slash < 0 ? undefined : token.slice(slash + 1),
		);
	};
}
