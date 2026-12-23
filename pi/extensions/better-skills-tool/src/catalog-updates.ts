import { randomUUID } from "node:crypto";
import type {
	ExtensionAPI,
	ExtensionContext,
	Skill,
} from "@earendil-works/pi-coding-agent";
import { discoverVisibleSkills } from "./discovery.js";
import { newSkillsNotice } from "./shared/tool-copy.js";

const CATALOG = "better-skills-catalog";

function previousNames(ctx: ExtensionContext): Set<string> | undefined {
	const entry = ctx.sessionManager
		.getBranch()
		.findLast(
			(item) =>
				(item.type === "custom" || item.type === "custom_message") &&
				item.customType === CATALOG,
		);
	const snapshot =
		entry?.type === "custom"
			? entry.data
			: entry?.type === "custom_message"
				? entry.details
				: undefined;
	if (!snapshot || typeof snapshot !== "object" || !("names" in snapshot))
		return;
	const names = snapshot.names;
	if (Array.isArray(names) && names.every((name) => typeof name === "string"))
		return new Set(names);
}

export async function catalogUpdate(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	loadedSkills: readonly Skill[],
) {
	let names: string[];
	try {
		const skills = await discoverVisibleSkills({
			loadedSkills,
			projectCwd: ctx.isProjectTrusted() ? ctx.cwd : undefined,
		});
		names = [...new Set(skills.map((skill) => skill.name))];
	} catch {
		// A broken fallback catalog should fail the tool, not every Pi turn.
		return;
	}
	const previous = previousNames(ctx);
	const added = previous ? names.filter((name) => !previous.has(name)) : [];
	if (!added.length) {
		if (!previous || previous.size !== names.length)
			pi.appendEntry(CATALOG, { names });
		return;
	}
	// The notice itself commits the new baseline on this branch. No queued turn.
	return {
		message: {
			customType: CATALOG,
			display: false,
			content: newSkillsNotice(added),
			details: {
				names,
				"@howaboua/pi-codex-conversion/developer-message": {
					protocol: 1,
					id: randomUUID(),
				},
			},
		},
	};
}
