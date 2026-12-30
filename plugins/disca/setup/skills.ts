import {
	type Context,
	type KindName,
	type Reference,
	type SessionId,
	type Source,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	makeThing,
	thingIdFor,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { discaPlugin } from "../plugin.ts";
import {
	SKILL_KIND_NAME,
	WRITING_SKILLS_KEY,
} from "../shared/roam-skill-readers/bundled.ts";
import { SKILL_PREFIX } from "../shared/roam-resident/resident.ts";
import maintenance from "./skills/house-maintenance.txt";
import keeping from "./skills/vault-keeping.txt";

const starters = [
	{
		key: "house-maintenance",
		name: "Discord maintenance",
		markdown: maintenance,
	},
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

type RoamContext = Parameters<
	ReturnType<typeof discaPlugin.thingValue>["start"]
>[2];

/** She writes no skills, so Better Skills' guide to them would only be in her way. */
export async function hideWritingSkills(session: SessionId, root: RoamContext) {
	const pi = await (await root.get(Things, {})).pi({}, root);
	const home = await root.get(Workspace, {
		workspace: session as unknown as WorkspaceId,
	});
	const kind = { name: SKILL_KIND_NAME as KindName } as Parameters<
		typeof thingIdFor
	>[1];
	if (!home.hideThing) throw new Error("This chat isn't ours to change");
	await home.hideThing(
		{ thing: thingIdFor(pi, kind, WRITING_SKILLS_KEY), shown: false },
		root,
	);
}
