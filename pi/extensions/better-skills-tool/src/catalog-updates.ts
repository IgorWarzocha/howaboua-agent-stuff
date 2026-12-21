import { randomUUID } from "node:crypto";
import type {
	ExtensionAPI,
	ExtensionContext,
	Skill,
} from "@earendil-works/pi-coding-agent";
import { discoverVisibleSkills } from "./discovery.js";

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

export function catalogUpdate(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	loadedSkills: readonly Skill[],
) {
	let names: string[];
	try {
		const skills = discoverVisibleSkills({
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
	// Pi accepts malformed names with a warning. Never promote arbitrary
	// frontmatter into developer instructions or inline a bulk install.
	const content =
		added.length <= 12 &&
		added.every(
			(name) => name.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name),
		)
			? "New skills available through the skills tool: " + added.join(", ")
			: "New skills available. Use the skills tool to see the updated catalog.";
	// The notice itself commits the new baseline on this branch. No queued turn.
	return {
		message: {
			customType: CATALOG,
			display: false,
			content,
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
