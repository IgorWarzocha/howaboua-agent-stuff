import {
	callerKeyOf,
	type EpochMs,
	type ThingId,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { BoardKind } from "@earendil-works/pi-roam/v1/canvas";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { Gives } from "@earendil-works/pi-roam/v1/server";
import type { RoamContext } from "../plugin.ts";
import type { AccessChecker } from "./access.ts";
import type { DiscoveredWorkspace } from "./roam-source.ts";
import type { NoteRow } from "./links.ts";

export interface ContentItem {
	readonly thing: ThingId;
	readonly kind: string;
	readonly name: string;
}

// Only the caller's local, readable originals. Do not follow inherited Things
// into every descendant or derive visibility from access to another item.
export async function placeContent(
	ctx: RoamContext,
	access: AccessChecker,
	workspace: WorkspaceId,
	kinds: ReadonlySet<string>,
) {
	const grants = await ctx.get(Gives, {
		workspace,
		callerKey: callerKeyOf(access.roamCaller()),
	});
	try {
		const answers = await until(grants.answers, () => true, ctx);
		const items: ContentItem[] = [];
		for (const [id, answer] of Object.entries(answers)) {
			if (answer.depth !== 0 || !answer.ticks.includes("read")) continue;
			if (answer.kind !== DocumentKind.name && !kinds.has(answer.kind))
				continue;
			items.push({
				thing: id as ThingId,
				kind: answer.kind,
				name: answer.name,
			});
		}
		return { items, readable: !!answers[workspace]?.ticks.length };
	} finally {
		grants.release();
	}
}

function kindLabel(kind: string) {
	if (kind === BoardKind.name) return "Canvas";
	const leaf = kind.split(".").at(-1) ?? kind;
	return leaf.replace(/[-_]/gu, " ").replace(/\b\w/gu, (c) => c.toUpperCase());
}

// No serialized widget source, media, settings or app state in the index.
// A native item never owns a Markdown path, even if named like a daily note.
export function contentRow(
	item: ContentItem,
	workspaceId: WorkspaceId,
	space: string,
	content: string,
	touchedAt: EpochMs,
): NoteRow {
	const title = item.name.trim() || kindLabel(item.kind);
	const id = "thing:" + item.thing;
	return {
		id,
		space,
		workspaceId,
		thingId: item.thing,
		path: title,
		spacePath: id,
		title,
		description: "",
		noteType: kindLabel(item.kind),
		tagsJson: "[]",
		aliasesJson: "[]",
		propertiesJson: "{}",
		content,
		pinned: false,
		createdBy: "Roam",
		updatedBy: "Roam",
		createdAt: touchedAt,
		updatedAt: touchedAt,
	};
}

// Reuse parses and links only while the caller sees the same local items.
// A revoked parent may still have a direct share, but not its former label.
export async function samePlaceContent(
	ctx: RoamContext,
	access: AccessChecker,
	places: readonly DiscoveredWorkspace[],
) {
	if (access.caller.kind !== "person") return true;
	const kinds = new Set(access.caller.contentKinds.split(","));
	for (const place of places) {
		const before = place.items;
		if (!before) return false;
		const { readable, items } = await placeContent(
			ctx,
			access,
			place.workspaceId,
			kinds,
		);
		if (place.space && readable !== !place.sharedOnly) return false;
		if (
			items.length !== before.length ||
			items.some(
				({ thing, name }, i) =>
					thing !== before[i]?.thing || name !== before[i]?.name,
			)
		)
			return false;
	}
	return true;
}
