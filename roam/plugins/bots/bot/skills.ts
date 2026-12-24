// A bot's own skills are documents in its chat. Their names and first lines are in its prompt, the rest is read when needed.
import {
	type Context,
	idOf,
	type SessionId,
	ThingsList,
	until,
} from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { chord, section } from "@earendil-works/pi-roam/v1/worker";
import {
	getThingWith,
	shownText,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { placeOf } from "../place.ts";
import { SKILL } from "../skills/first.ts";
import { cut, skillsOf } from "../tool-copy.ts";

const WHEN_CHARS = 160;

/** The first line that is no heading says when to read it. */
const whenOf = (markdown: string) =>
	cut(
		markdown
			.split("\n")
			.find((line) => line.trim() && !line.startsWith("#"))
			?.trim() ?? "",
		WHEN_CHARS,
	);

const readSkills = (session: SessionId, context: Context) =>
	chord(async (ctx) => {
		const things = await ctx.get(ThingsList, {
			workspace: placeOf(session),
			kind: DocumentKind.name,
			from: "",
		});
		const { rows } = await until(things.list, () => true, ctx);
		const found = await Promise.all(
			rows
				.filter(({ name }) => name.startsWith(SKILL))
				.map(async (row) => {
					const id = idOf(DocumentKind, row);
					if (!id) return [];
					const document = await getThingWith(DocumentKind, id, "read", ctx);
					const { markdown } = await document.readText({}, ctx);
					const name = row.name.slice(SKILL.length);
					return [{ id, name, when: whenOf(markdown) }];
				}),
		);
		return found.flat();
	}, context);

/** Keeps what this window saw first, so a new skill never resends the prompt. */
export const skillsSection = (session: () => SessionId | undefined) =>
	section("your_skills", async ({ shown }, context) => {
		const kept = shownText(shown, "your_skills");
		if (kept !== undefined) return kept;
		const id = session();
		if (!id) return;
		// Without them it still works.
		const skills = await readSkills(id, context).catch(() => []);
		return skills.length ? skillsOf(skills) : undefined;
	});
