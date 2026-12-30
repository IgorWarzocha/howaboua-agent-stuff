import {
	idOf,
	type ThingListRow,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	DocumentKind,
	type DocumentId,
} from "@earendil-works/pi-roam/v1/markdown-documents";

import { isValidSkillIdentifier } from "../shared/skill-validation.ts";

export const PREFIX = "Skill: ";
type Source = { id: DocumentId; title: string; from: WorkspaceId | null };
export type DocumentReference = Source & { path: string };
export type DocumentSkill = Source & {
	name: string;
	category: string | undefined;
	scope: "chat" | "project" | "global";
	level: number;
	references: DocumentReference[];
};

export function titleOf(row: ThingListRow) {
	return row.available &&
		!row.hidden &&
		row.letIn &&
		row.ticks.includes("read") &&
		row.name.startsWith(PREFIX)
		? row.name.slice(PREFIX.length).trim()
		: undefined;
}

// A title suffix keeps category discovery metadata-only. Changing it never changes the reference owner.
export function skillDocumentName(title: string, category: string) {
	return PREFIX + title + (category ? " · Category: " + category : "");
}

export function categoryProblem(category: string) {
	if (category === "external" || category === "roam") return "reservedCategory";
	if (category && !isValidSkillIdentifier(category)) return "invalidCategory";
	return undefined;
}

export function skillDocumentFields(value: string) {
	const match = /^(.+) · Category: ([a-z0-9-]+)$/u.exec(value);
	if (match?.[1] && match[2] && !categoryProblem(match[2]))
		return { title: match[1], category: match[2] };
	return { title: value, category: undefined };
}

function skillName(title: string) {
	return (
		title
			.normalize("NFKC")
			.toLowerCase()
			.replace(/[^\p{L}\p{N}]+/gu, "-")
			.replace(/^-|-$/gu, "") || "skill"
	);
}

export function referencePath(value: string): string | undefined {
	const path = value.replace(/\.md$/iu, "");
	return path
		.split("/")
		.every((part) => part && !part.startsWith(".") && !/[\s;@:\\]/u.test(part))
		? path
		: undefined;
}

export function packages(
	rows: readonly ThingListRow[],
	project: WorkspaceId | null,
) {
	const skills: DocumentSkill[] = [];
	const references: DocumentReference[] = [];
	for (const row of rows) {
		const { from } = row;
		if (from !== null && row.level !== 0 && from !== project) continue;
		const raw = titleOf(row);
		const id = idOf(DocumentKind, row);
		if (!id || !raw) continue;
		const { title, category } = skillDocumentFields(raw);
		const split = title.indexOf("/references/");
		if (split < 0) {
			const scope = !from ? "chat" : row.level === 0 ? "global" : "project";
			skills.push({
				id,
				title,
				category,
				from,
				scope,
				level: row.level,
				name: skillName(title),
				references: [],
			});
			continue;
		}
		const path = referencePath(title.slice(split + "/references/".length));
		if (path) references.push({ id, title, from, path });
	}
	for (const ref of references) {
		const owner = ref.title.split("/references/")[0];
		const parents = skills.filter(
			(s) => s.from === ref.from && s.title === owner,
		);
		// Never silently attach a supplement to two identically titled skills.
		if (parents.length === 1) parents[0]?.references.push(ref);
	}
	return skills;
}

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
