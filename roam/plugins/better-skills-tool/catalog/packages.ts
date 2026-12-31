// How Roam skills are named and which pages belong together.
import {
	idOf,
	type ThingListRow,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	DocumentKind,
	type DocumentId,
} from "@earendil-works/pi-roam/v1/markdown-documents";
import type { SkillId } from "../skills/kind.ts";
import { skillName } from "../skills/name.ts";

export { skillName };

const PREFIX = "Skill: ";
const REFERENCES = "/references/";

type Placed = {
	title: string;
	name: string;
	category: string | undefined;
	from: WorkspaceId | null;
	scope: "chat" | "project" | "global";
	level: number;
};
export type DocumentReference = { id: DocumentId; title: string; path: string };
export type DocumentSkill = Placed & {
	kind: "page";
	id: DocumentId;
	references: DocumentReference[];
};
export type NativeSkill = Placed & {
	kind: "skill";
	id: SkillId;
	description: string;
	/** Paths inside the skill. */
	files: readonly string[];
};
export type RoamSkill = NativeSkill | DocumentSkill;

export const usable = (row: ThingListRow) =>
	row.available && !row.hidden && row.letIn && row.ticks.includes("read");

export const scopeOf = ({ from, level }: ThingListRow) =>
	!from ? "chat" : level === 0 ? "global" : "project";

export function titleOf(row: ThingListRow) {
	return row.name.startsWith(PREFIX)
		? row.name.slice(PREFIX.length).trim()
		: undefined;
}

function pageFields(value: string) {
	const match = /^(.+) · Category: ([a-z0-9]+(?:-[a-z0-9]+)*)$/u.exec(value);
	return match?.[1]
		? { title: match[1], category: match[2] }
		: { title: value, category: undefined };
}

function referencePath(value: string): string | undefined {
	const path = value.replace(/\.md$/iu, "");
	return path
		.split("/")
		.every((part) => part && !part.startsWith(".") && !/[\s;@:\\]/u.test(part))
		? path
		: undefined;
}

export function documentPackages(rows: readonly ThingListRow[]) {
	const skills: DocumentSkill[] = [];
	const references: (DocumentReference & { from: WorkspaceId | null })[] = [];
	for (const row of rows) {
		const raw = titleOf(row);
		const id = idOf(DocumentKind, row);
		if (!id || !raw) continue;
		const { title, category } = pageFields(raw);
		const split = title.indexOf(REFERENCES);
		if (split < 0) {
			skills.push({
				kind: "page",
				id,
				title,
				category,
				from: row.from,
				scope: scopeOf(row),
				level: row.level,
				name: skillName(title),
				references: [],
			});
			continue;
		}
		const path = referencePath(title.slice(split + REFERENCES.length));
		if (path) references.push({ id, title, from: row.from, path });
	}
	for (const { from, ...ref } of references) {
		const owner = ref.title.split(REFERENCES)[0];
		const parents = skills.filter((s) => s.from === from && s.title === owner);
		// Never silently attach a supplement to two identically titled skills.
		if (parents.length === 1) parents[0]?.references.push(ref);
	}
	return skills;
}

export type SelectableSkill = RoamSkill & {
	selector: string;
	shadowed: boolean;
};

/**
 * One skill per name, the nearest: chat, project, Global, home folder. In the same place the one in Roam wins over a
 * file. A Roam skill that lost its name is still reached with its id.
 */
export function onePerName<F extends { name: string; atHome: boolean }>(
	files: readonly F[],
	skills: readonly RoamSkill[],
) {
	const roam = skills.map((skill): SelectableSkill => {
		const shadowed =
			skills.some(
				(other) => other.name === skill.name && other.level > skill.level,
			) ||
			(skill.scope === "global" &&
				files.some(({ name, atHome }) => !atHome && name === skill.name));
		const duplicate = skills.some(
			(other) =>
				other.id !== skill.id &&
				other.name === skill.name &&
				other.from === skill.from,
		);
		const selector = skill.name + (shadowed || duplicate ? "@" + skill.id : "");
		return { ...skill, selector, shadowed };
	});
	const taken = new Set(
		roam.flatMap(({ name, shadowed }) => (shadowed ? [] : [name])),
	);
	return { roam, files: files.filter(({ name }) => !taken.has(name)) };
}

/** Older chats still know names as `roam:writing` and `file:writing`. Where a skill is kept is ours to know. */
export const withoutOrigin = (selector: string) =>
	selector.replace(/^(?:roam|file):/u, "");

/** The name in `writing@id`. A skill that moves from a file into Roam isn't a new one. */
export const plainName = (selector: string) =>
	withoutOrigin(selector).replace(/@.*$/u, "");

/** A skill's file by its path, with or without `references/` and `.md`. */
export const skillFile = ({ files }: NativeSkill, path: string) =>
	[path, path + ".md", "references/" + path, "references/" + path + ".md"].find(
		(candidate) => files.includes(candidate),
	);
