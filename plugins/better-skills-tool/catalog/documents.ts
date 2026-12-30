import {
	type Context,
	idOf,
	type ThingListRow,
	ThingsList,
	until,
	withTicks,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	DocumentKind,
	type DocumentId,
} from "@earendil-works/pi-roam/v1/markdown-documents";
import { chord } from "@earendil-works/pi-roam/v1/worker";

const PREFIX = "Skill: ";
type Source = { id: DocumentId; title: string; from: WorkspaceId | null };
export type DocumentReference = Source & { path: string };
export type DocumentSkill = Source & {
	name: string;
	scope: "chat" | "project" | "global";
	level: number;
	references: DocumentReference[];
};

function titleOf(row: ThingListRow) {
	return row.available &&
		!row.hidden &&
		row.letIn &&
		row.ticks.includes("read") &&
		row.name.startsWith(PREFIX)
		? row.name.slice(PREFIX.length).trim()
		: undefined;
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

function packages(rows: readonly ThingListRow[], project: WorkspaceId | null) {
	const skills: DocumentSkill[] = [];
	const references: DocumentReference[] = [];
	for (const row of rows) {
		const { from } = row;
		if (from !== null && row.level !== 0 && from !== project) continue;
		const title = titleOf(row);
		const id = idOf(DocumentKind, row);
		if (!id || !title) continue;
		const split = title.indexOf("/references/");
		if (split < 0) {
			const scope = !from ? "chat" : row.level === 0 ? "global" : "project";
			skills.push({
				id,
				title,
				from,
				scope,
				level: row.level,
				name: skillName(title),
				references: [],
			});
			continue;
		}
		const path = title
			.slice(split + "/references/".length)
			.replace(/\.md$/iu, "");
		if (
			path
				.split("/")
				.every(
					(part) => part && !part.startsWith(".") && !/[\s;@:\\]/u.test(part),
				)
		)
			references.push({ id, title, from, path });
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

export function documentSkills(context: Context, includeProject = true) {
	return chord(async (ctx) => {
		const principal = ctx.principal;
		if (principal?.kind !== "worker") return [];
		const workspace = principal.session as unknown as WorkspaceId;
		const list = await ctx.get(ThingsList, {
			workspace,
			kind: DocumentKind.name,
			from: "",
		});
		const { rows } = await until(list.list, () => true, ctx);
		let project: WorkspaceId | null = null;
		if (
			includeProject &&
			rows.some((row) => row.from && row.level > 0 && titleOf(row))
		) {
			const here = await ctx.get(Workspace, { workspace });
			const parent = here.info.value.parent;
			if (parent && rows.some((row) => row.from === parent)) {
				const above = await ctx.get(Workspace, { workspace: parent });
				if (above.info.value.kind === Project.name) project = parent;
			}
		}
		return packages(rows, project);
	}, context);
}

export function readDocument(
	skill: DocumentSkill,
	context: Context,
	reference?: DocumentReference,
) {
	return chord(async (ctx) => {
		if (ctx.principal?.kind !== "worker") throw new Error("No session");
		const workspace = ctx.principal.session as unknown as WorkspaceId;
		const target = reference ?? skill;
		const visible = async () => {
			const current = (
				await documentSkills(ctx, skill.scope === "project")
			).find(
				(s) =>
					s.id === skill.id && s.title === skill.title && s.from === skill.from,
			);
			if (
				!current ||
				(reference &&
					!current.references.some(
						(r) => r.id === reference.id && r.title === reference.title,
					))
			)
				throw new Error("Skill unavailable");
			return current;
		};
		await visible();
		const ref = await ctx.get(DocumentKind.contract, {
			workspace,
			thing: target.id,
		});
		const read = withTicks(ref, "read");
		if (!read) throw new Error("Skill unavailable");
		const { markdown } = await read.readText({}, ctx);
		const current = await visible();
		if (!withTicks(ref, "read")) throw new Error("Skill unavailable");
		return { markdown, references: current.references };
	}, context);
}
