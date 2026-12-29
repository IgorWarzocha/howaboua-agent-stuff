import type {
	Context,
	Reference,
	SessionId,
	Source,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { makeThing, type Things } from "@earendil-works/pi-roam/v1/server";
import { discaPlugin } from "../plugin.ts";
import { SKILL_PREFIX } from "../shared/roam-resident/resident.ts";
import maintenance from "./skills/house-maintenance.txt";
import creating from "./skills/skill-creator.txt";
import keeping from "./skills/vault-keeping.txt";

const starters = [
	{
		key: "house-maintenance",
		name: "Discord maintenance",
		markdown: maintenance,
	},
	{ key: "skill-creator", name: "Writing skills", markdown: creating },
	{ key: "vault-keeping", name: "Keeping your pages", markdown: keeping },
];

// Key by chat so rerunning setup, even with replacement settings, keeps edits and renames.
export async function ensureDiscaSkills(
	things: Reference<typeof Things>,
	session: SessionId,
	by: Source,
	ctx: Context,
) {
	for (const { key, name, markdown } of starters) {
		await makeThing(
			things,
			DocumentKind,
			{
				workspace: session as unknown as WorkspaceId,
				name: SKILL_PREFIX + name,
				input: { markdown },
				by,
				key: discaPlugin.id("skill-" + key) + ":" + session,
			},
			ctx,
		);
	}
}
