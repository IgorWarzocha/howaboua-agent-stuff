import {
	type Context,
	idOf,
	type ThingListRow,
	ThingsList,
	until,
	withTicks,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	DocumentKind,
	type DocumentId,
} from "@earendil-works/pi-roam/v1/markdown-documents";
import { chord } from "@earendil-works/pi-roam/v1/worker";

const PREFIX = "Skill: ";
export type DocumentSkill = { id: DocumentId; title: string; name: string };

function titleOf(row: ThingListRow) {
	return row.available && !row.hidden && row.name.startsWith(PREFIX)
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

// Use only the worker's current chat. A reachable document elsewhere is not a skill here.
export function documentSkills(context: Context) {
	return chord(async (ctx) => {
		const principal = ctx.principal;
		if (principal?.kind !== "worker") return [];
		const workspace = principal.session as unknown as WorkspaceId;
		const list = await ctx.get(ThingsList, {
			workspace,
			kind: DocumentKind.name,
			from: "here",
		});
		const { rows } = await until(list.list, () => true, ctx);
		const skills: DocumentSkill[] = [];
		for (const row of rows) {
			const title = titleOf(row);
			const id = idOf(DocumentKind, row);
			if (!id || !title) continue;
			try {
				const ref = await ctx.get(DocumentKind.contract, {
					workspace,
					thing: id,
				});
				if (withTicks(ref, "read"))
					skills.push({ id, title, name: skillName(title) });
			} catch {
				ctx.abortSignal?.throwIfAborted();
				// A revoked document must not suppress the other sources.
			}
		}
		return skills;
	}, context);
}

export function readDocument(skill: DocumentSkill, context: Context) {
	return chord(async (ctx) => {
		if (ctx.principal?.kind !== "worker") throw new Error("No session");
		const workspace = ctx.principal.session as unknown as WorkspaceId;
		const list = await ctx.get(ThingsList, {
			workspace,
			kind: DocumentKind.name,
			from: "here",
		});
		const visible = async () =>
			(await until(list.list, () => true, ctx)).rows.some(
				(row) => row.thing === skill.id && titleOf(row) === skill.title,
			);
		if (!(await visible())) throw new Error("Skill unavailable");
		const ref = await ctx.get(DocumentKind.contract, {
			workspace,
			thing: skill.id,
		});
		const read = withTicks(ref, "read");
		if (!read) throw new Error("Skill unavailable");
		const { markdown } = await read.readText({}, ctx);
		if (!(await visible()) || !withTicks(ref, "read"))
			throw new Error("Skill unavailable");
		return markdown;
	}, context);
}
