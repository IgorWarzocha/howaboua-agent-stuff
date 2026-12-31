// A resident's own skills are documents in its chat. Their names and first lines are in its prompt, the rest is read when needed.
import {
	type Context,
	idOf,
	type SessionId,
	type WorkspaceId,
	ThingsList,
	until,
} from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { chord, section } from "@earendil-works/pi-roam/v1/worker";
import {
	getThingWith,
	shownText,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { SKILL_PREFIX } from "./resident.ts";

const skillsOf = (
	skills: readonly { id: string; name: string; when: string }[],
) =>
	`Your own skills, documents in this chat. One fits→read it before you start:\n${skills.map(({ id, name, when }) => `- ${name} (${id}): ${when}`).join("\n")}`;

const WHEN_CHARS = 160;

/** The first line that is no heading says when to read it. */
function whenOf(markdown: string) {
	const line =
		markdown
			.split("\n")
			.find((line) => line.trim() && !line.startsWith("#"))
			?.trim() ?? "";
	return line.length > WHEN_CHARS
		? line.slice(0, WHEN_CHARS) + "… (cut)"
		: line;
}

const readSkills = (session: SessionId, context: Context) =>
	chord(async (ctx) => {
		const things = await ctx.get(ThingsList, {
			workspace: session as unknown as WorkspaceId,
			kind: DocumentKind.name,
			from: "here",
		});
		const { rows } = await until(things.list, () => true, ctx);
		const found = await Promise.all(
			rows
				.filter(
					({ name, available, hidden }) =>
						available && !hidden && name.startsWith(SKILL_PREFIX),
				)
				.map(async (row) => {
					const id = idOf(DocumentKind, row);
					if (!id) return [];
					const document = await getThingWith(DocumentKind, id, "read", ctx);
					const { markdown } = await document.readText({}, ctx);
					const name = row.name.slice(SKILL_PREFIX.length);
					return [{ id, name, when: whenOf(markdown) }];
				}),
		);
		return found.flat();
	}, context);

/** Keeps what this window saw first, so a new skill never resends the prompt. */
export const skillsSection = (
	session: () => SessionId | undefined,
	key = "your_skills",
) =>
	section(key, async ({ shown }, context) => {
		const id = session();
		if (!id) return;
		const kept = shownText(shown, key);
		if (kept !== undefined) return kept;
		// Without them it still works.
		const skills = await readSkills(id, context).catch(() => []);
		return skills.length ? skillsOf(skills) : undefined;
	});
