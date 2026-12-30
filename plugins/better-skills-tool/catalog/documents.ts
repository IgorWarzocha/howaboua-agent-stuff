import {
	type Context,
	ThingsList,
	until,
	withTicks,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { chord } from "@earendil-works/pi-roam/v1/worker";

import {
	packages,
	titleOf,
	type DocumentSkill,
	type DocumentReference,
} from "./packages.ts";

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
