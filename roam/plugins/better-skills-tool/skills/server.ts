// Serves skills: live text, details, files and versions, kept in step for lists.
import { type Caller, invalid, type Source } from "@earendil-works/pi-roam/v1";
import {
	serveSelections,
	setRowFacts,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import {
	type RoamContext,
	type RoamFacetHost,
	skillsPlugin,
} from "../plugin.ts";
import {
	AllSkills,
	type Author,
	Details,
	type SkillContent,
	type SkillId,
	SkillKind,
	SkillText,
} from "./kind.ts";
import { serveSkillStore, SkillStore } from "./store.ts";

const Text = skillsPlugin.textServer(SkillKind, SkillText, {
	maxLength: 256 * 1024,
});
const DetailsValue = skillsPlugin.thingValue(SkillKind, "details", {
	version: 1,
	schema: Details,
	empty: { description: "", category: "" },
});

const authorOf = (by: Caller | Source): Author =>
	by.kind === "person"
		? { kind: "person", who: by.person }
		: by.kind === "agent"
			? { kind: "agent", who: by.session }
			: { kind: "other", who: "" };

export function serveSkills(host: RoamFacetHost) {
	serveSkillStore(host);
	serveSelections(host, [AllSkills]);
	thingServer(host, SkillKind, {
		texts: [Text],
		values: [DetailsValue],
		making: async ({ thing, input, by }, ctx) => {
			const {
				markdown = "",
				description = "",
				category = "",
				files = [],
			} = input;
			if (new Set(files.map(({ path }) => path)).size !== files.length)
				throw invalid("args", "Two files have the same path");
			await Text.start(thing, markdown, ctx);
			await DetailsValue.start(thing, { description, category }, ctx);
			const store = await ctx.get(SkillStore, {});
			await store.replaceFiles({ skill: thing, files }, ctx);
			await store.keep(
				{
					skill: thing,
					by: authorOf(by),
					content: { markdown, description, category, files },
				},
				ctx,
			);
		},
		made: async ({ thing, input }, ctx) => {
			const { description = "", category = "" } = input;
			await setRowFacts(
				await ctx.get(Things, {}),
				SkillKind,
				{ row: thing, summary: { description, category } },
				ctx,
			);
		},
		deleted: async (skill, ctx) => {
			await (await ctx.get(SkillStore, {})).clear({ skill }, ctx);
		},
		implement: ({ self, thing: skill, caller }) => {
			const text = Text.at(self, skill, caller);
			const details = DetailsValue.at(self, skill);
			const store = self.get(SkillStore, {});
			const things = self.get(Things, {});
			const files = self.liveQuery(store.files.of, { skill }, { first: 50 });
			const versions = self.liveQuery(
				store.versions.of,
				{ skill },
				{ first: 100 },
			);

			const whole = async (ctx: RoamContext): Promise<SkillContent> => ({
				markdown: (await text.read(ctx)).text,
				...details.value.value,
				files: await store.readFiles({ skill }, ctx),
			});
			const keep = async (ctx: RoamContext) => {
				await store.keep(
					{ skill, by: authorOf(caller), content: await whole(ctx) },
					ctx,
				);
			};
			/** What was typed before stays restorable, then the change is a version of its own. */
			const changing = async (
				ctx: RoamContext,
				change: () => Promise<unknown>,
			) => {
				await keep(ctx);
				await change();
				await keep(ctx);
				return null;
			};
			const describe = async (next: Details, ctx: RoamContext) => {
				await details.update(() => next, ctx);
				await setRowFacts(
					things,
					SkillKind,
					{ row: skill as SkillId, summary: next },
					ctx,
				);
			};
			return {
				...text.members,
				details: () => details.value,
				files: () =>
					self.derive([files], ([{ rows }]) => rows.map(({ path }) => path)),
				versions: () => self.derive([versions], ([{ rows }]) => [...rows]),
				content: (_, ctx) => whole(ctx),
				readFile: async ({ path }, ctx) => {
					const found = (await store.readFiles({ skill }, ctx)).find(
						(file) => file.path === path,
					);
					if (!found) throw invalid("args", "This skill has no file " + path);
					return found.content;
				},
				readVersion: ({ version }, ctx) =>
					store.readVersion({ skill, version }, ctx),
				edit: ({ edits }, ctx) => changing(ctx, () => text.replace(edits, ctx)),
				change: ({ markdown, ...fields }, ctx) =>
					changing(ctx, async () => {
						if (markdown !== undefined) await text.setText(markdown, ctx);
						const now = details.value.value;
						const next = {
							description: fields.description ?? now.description,
							category: fields.category ?? now.category,
						};
						if (
							next.description !== now.description ||
							next.category !== now.category
						)
							await describe(next, ctx);
					}),
				writeFile: (file, ctx) =>
					changing(ctx, () => store.writeFile({ skill, ...file }, ctx)),
				removeFile: ({ path }, ctx) =>
					changing(ctx, () => store.removeFile({ skill, path }, ctx)),
				keepVersion: async (_, ctx) => {
					await keep(ctx);
					return null;
				},
				restore: async ({ version }, ctx) => {
					const {
						markdown,
						description,
						category,
						files: kept,
					} = await store.readVersion({ skill, version }, ctx);
					return changing(ctx, async () => {
						await text.setText(markdown, ctx);
						await describe({ description, category }, ctx);
						await store.replaceFiles({ skill, files: kept }, ctx);
					});
				},
			};
		},
	});
}
