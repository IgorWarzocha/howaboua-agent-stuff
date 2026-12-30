// Categories are a word on each skill. One without skills yet is this device's until something is dropped in it.
import { arr, str } from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import { skillsPlugin } from "../plugin.ts";
import type { SkillRow } from "./calls.ts";

const web = plugin(skillsPlugin.name);

export const EmptyCategories = web.pageSlot<string[]>("empty-categories", {
	initial: [],
	stored: {
		version: 1,
		schema: arr(str()),
	},
});

/** "Code review" as agents type it. */
export const categoryOf = (label: string) =>
	label
		.toLowerCase()
		.replace(/[^a-z0-9]+/gu, "-")
		.replace(/^-|-$/gu, "")
		.slice(0, 64)
		.replace(/-$/u, "");

export function labelOf(category: string) {
	const words = category.replaceAll("-", " ");
	return words.charAt(0).toUpperCase() + words.slice(1);
}

export const matches = (
	search: string,
	...texts: readonly (string | undefined)[]
) => {
	const words = search.toLowerCase().split(/\s+/u).filter(Boolean);
	const all = texts.join(" ").toLowerCase();
	return words.every((word) => all.includes(word));
};

/** Uncategorised skills come last. */
export function grouped<R extends SkillRow>(
	rows: readonly R[],
	empty: readonly string[],
) {
	const groups = new Map<string, R[]>();
	for (const category of empty) groups.set(category, []);
	for (const row of rows) {
		const group = groups.get(row.category);
		if (group) group.push(row);
		else groups.set(row.category, [row]);
	}
	return [...groups]
		.map(([category, skills]) => ({ category, skills }))
		.sort((a, b) =>
			a.category && b.category
				? a.category.localeCompare(b.category)
				: a.category
					? -1
					: 1,
		);
}
