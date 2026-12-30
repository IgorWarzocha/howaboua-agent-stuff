// Puts the skill about writing skills in Global once. After that it's the person's: edited, moved or deleted for good.
import {
	contribute,
	method,
	nul,
	obj,
	bool,
	reportError,
	str,
} from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { type RoamFacetHost, skillsPlugin } from "../plugin.ts";
import { WRITING_SKILLS_KEY } from "../shared/roam-skill-readers/bundled.ts";
import { SkillKind } from "./kind.ts";
import markdown from "./writing-skills.txt";

const Placed = skillsPlugin.table("placed-skills", {
	version: 1,
	columns: { key: str() },
	key: ["key"],
});

const PlacedSkills = skillsPlugin.local("placed-skills-store", {
	version: 1,
	params: {},
	members: {
		has: method(obj({ key: str() }), bool()),
		add: method(obj({ key: str() }), nul()),
	},
});

export function serveBundledSkill(host: RoamFacetHost) {
	host.serve(PlacedSkills, (_params, self) => {
		const placed = self.table(Placed);
		return {
			has: ({ key }, ctx) =>
				self.tx(async (tx) => !!(await tx.get(placed, { key })), ctx),
			add: ({ key }, ctx) =>
				self.tx(async (tx) => {
					tx.put(placed, { key });
					return null;
				}, ctx),
		};
	});
	contribute(host, skillsPlugin.id("bundled"), (part) => {
		part.onLive(async (ctx) => {
			try {
				const store = await ctx.get(PlacedSkills, {});
				const key = WRITING_SKILLS_KEY;
				if (await store.has({ key }, ctx)) return;
				const things = await ctx.get(Things, {});
				await makeThing(
					things,
					SkillKind,
					{
						workspace: await things.pi({}, ctx),
						name: "Writing skills",
						input: {
							description:
								"Read before making or changing a skill, for yourself, a project, a repository or everywhere.",
							markdown,
						},
						by: { kind: "plugin", plugin: skillsPlugin.name },
						key,
					},
					ctx,
				);
				await store.add({ key }, ctx);
			} catch (error) {
				if (!ctx.abortSignal?.aborted)
					reportError("skills: could not add Writing skills", error, ctx);
			}
		});
	});
}
