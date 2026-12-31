// Skills that live in Roam: the Skill kind, and the "Skill: …" pages bots and older chats keep.
import {
	type Context,
	idOf,
	type KindName,
	type ThingListRow,
	ThingsList,
	until,
	withTicks,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { SkillKind } from "../skills/kind.ts";
import {
	documentPackages,
	type DocumentReference,
	type DocumentSkill,
	type NativeSkill,
	type RoamSkill,
	scopeOf,
	skillName,
	titleOf,
	usable,
} from "./packages.ts";

const PAGE_DESCRIPTION_CHARS = 160;

/** Skills agents here can use, without their text. `files` and `description` of a page stay empty. */
export function roamSkills(context: Context, includeProject = true) {
	return chord(async (ctx): Promise<RoamSkill[]> => {
		if (ctx.principal?.kind !== "worker") return [];
		const workspace = ctx.principal.session as unknown as WorkspaceId;
		const rowsOf = async ({ name: kind }: { readonly name: KindName }) => {
			const list = await ctx.get(ThingsList, { workspace, kind, from: "" });
			return (await until(list.list, () => true, ctx)).rows;
		};
		const [skillRows, pageRows] = await Promise.all([
			rowsOf(SkillKind),
			rowsOf(DocumentKind),
		]);
		const skills = skillRows.filter(usable);
		const pages = pageRows.filter((row) => usable(row) && titleOf(row));
		let project: WorkspaceId | null = null;
		if (
			includeProject &&
			[...skills, ...pages].some((row) => row.from && row.level > 0)
		) {
			const here = await ctx.get(Workspace, { workspace });
			const parent = here.info.value.parent;
			if (parent) {
				const above = await ctx.get(Workspace, { workspace: parent });
				if (above.info.value.kind === Project.name) project = parent;
			}
		}
		const reaches = ({ from, level }: ThingListRow) =>
			from === null || level === 0 || from === project;
		const native = await Promise.all(
			skills.filter(reaches).map(async (row): Promise<NativeSkill[]> => {
				const id = idOf(SkillKind, row);
				if (!id) return [];
				const ref = await ctx.get(SkillKind.contract, { workspace, thing: id });
				const read = withTicks(ref, "read");
				if (!read) return [];
				const [{ description, category }, files] = await Promise.all([
					until(read.details, () => true, ctx),
					until(read.files, () => true, ctx),
				]);
				return [
					{
						kind: "skill",
						id,
						title: row.name,
						name: skillName(row.name),
						category: category || undefined,
						description,
						from: row.from,
						scope: scopeOf(row),
						level: row.level,
						files,
					},
				];
			}),
		);
		return [...native.flat(), ...documentPackages(pages.filter(reaches))];
	}, context);
}

/** The first line that is no heading, as bots write it. */
function pageDescription(markdown: string) {
	const line =
		markdown
			.split("\n")
			.find((text) => text.trim() && !text.startsWith("#"))
			?.trim() ?? "";
	return line.length > PAGE_DESCRIPTION_CHARS
		? line.slice(0, PAGE_DESCRIPTION_CHARS) + "…"
		: line;
}

/** What each skill is for, by its id. */
export async function descriptionsOf(
	skills: readonly RoamSkill[],
	context: Context,
) {
	const found = await Promise.all(
		skills.map(async (skill) => [
			skill.id as string,
			skill.kind === "skill"
				? skill.description
				: await readPage(skill, context).then(
						({ markdown }) => pageDescription(markdown),
						() => "",
					),
		]),
	);
	return new Map(found as [string, string][]);
}

async function current<S extends RoamSkill>(skill: S, context: Context) {
	const now = (await roamSkills(context, skill.scope === "project")).find(
		(s) =>
			s.id === skill.id && s.title === skill.title && s.from === skill.from,
	);
	if (!now) throw new Error("Skill unavailable");
	return now as S;
}

export function readSkill(skill: NativeSkill, context: Context) {
	return chord(async (ctx) => {
		await current(skill, ctx);
		if (ctx.principal?.kind !== "worker") throw new Error("No session");
		const workspace = ctx.principal.session as unknown as WorkspaceId;
		const ref = await ctx.get(SkillKind.contract, {
			workspace,
			thing: skill.id,
		});
		const read = withTicks(ref, "read");
		if (!read) throw new Error("Skill unavailable");
		return read.content({}, ctx);
	}, context);
}

export function readPage(
	skill: DocumentSkill,
	context: Context,
	reference?: DocumentReference,
) {
	return chord(async (ctx) => {
		if (ctx.principal?.kind !== "worker") throw new Error("No session");
		const workspace = ctx.principal.session as unknown as WorkspaceId;
		const { references } = await current(skill, ctx);
		if (
			reference &&
			!references.some(
				(r) => r.id === reference.id && r.title === reference.title,
			)
		)
			throw new Error("Skill unavailable");
		const ref = await ctx.get(DocumentKind.contract, {
			workspace,
			thing: (reference ?? skill).id,
		});
		const read = withTicks(ref, "read");
		if (!read) throw new Error("Skill unavailable");
		const { markdown } = await read.readText({}, ctx);
		return { markdown, references };
	}, context);
}
