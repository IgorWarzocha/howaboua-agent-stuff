import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExternalSkillEntry } from "../shared/roam-skills/providers.ts";
import {
	type DocumentSkill,
	type DocumentReference,
	readDocument,
} from "./documents.ts";

export function documentSelectors(documents: DocumentSkill[]) {
	return documents.map((doc) => {
		const shadowed = documents.some(
			(d) => d.name === doc.name && d.level > doc.level,
		);
		const duplicate = documents.some(
			(d) => d.id !== doc.id && d.name === doc.name && d.from === doc.from,
		);
		const selector =
			"roam:" + doc.name + (shadowed || duplicate ? "@" + doc.id : "");
		return { ...doc, selector, shadowed };
	});
}

type NativeSkill = ReturnType<typeof documentSelectors>[number];

function referencePath(ref: DocumentReference, refs: DocumentReference[]) {
	const duplicate = refs.some((r) => r.id !== ref.id && r.path === ref.path);
	return "references/" + ref.path + (duplicate ? "@" + ref.id : "");
}

function nativeSelection(skill: NativeSkill, context: Context, path?: string) {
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
						.map((r) => skill.selector + "/" + referencePath(r, matches))
						.join(", "),
			);
		reference = matches[0];
		if (!reference)
			throw new Error(
				"Reference unavailable. Read " +
					skill.selector +
					" to list references.",
			);
	}
	return {
		kind: "host" as const,
		packagePart: reference ? ("reference" as const) : ("skill" as const),
		async load() {
			context.abortSignal?.throwIfAborted();
			const { markdown, references } = await readDocument(
				skill,
				context,
				reference,
			);
			const suffix = reference
				? "/" + referencePath(reference, references)
				: "";
			const inventory =
				!reference && references.length
					? "\n\nReferences:\n" +
						references
							.map((r) => "- " + referencePath(r, references))
							.join("\n")
					: "";
			return "--- " + skill.selector + suffix + " ---\n" + markdown + inventory;
		},
	};
}

export function catalogResolver(
	docs: NativeSkill[],
	providers: (ExternalSkillEntry & { selector: string })[],
	fileNames: Set<string>,
	context: Context,
) {
	let active: NativeSkill | undefined;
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
			(token.startsWith("references/") ||
				active.references.some(
					(r) =>
						r.path === token.replace(/\.md$/iu, "") ||
						r.path + "@" + r.id === token,
				))
		)
			return nativeSelection(active, context, token);

		const slash = token.indexOf("/");
		const name = slash < 0 ? token : token.slice(0, slash);
		const native = docs.filter(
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
					context.abortSignal?.throwIfAborted();
					return (
						"External skill " +
						match.selector +
						" must be loaded through its provider so approval gates are preserved:\n" +
						match.loadHint
					);
				},
			};
		active = match;
		return nativeSelection(
			match,
			context,
			slash < 0 ? undefined : token.slice(slash + 1),
		);
	};
}
