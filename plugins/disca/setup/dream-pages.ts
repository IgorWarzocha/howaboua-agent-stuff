import { createHash } from "node:crypto";
import {
	invalid,
	type Reference,
	type Context,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { makeThing, type Things } from "@earendil-works/pi-roam/v1/server";
import { discaPlugin } from "../plugin.ts";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const date = (at: number) => new Date(at).toISOString().slice(0, 10);
function dreamName(day: string, title: string) {
	const label = Array.from(title.trim()).slice(0, 70).join("");
	return "Dream: " + day + (label ? " · " + label : "");
}

export async function saveDream(
	things: Reference<typeof Things>,
	session: SessionId,
	spell: string,
	markdown: string,
	ctx: Context,
) {
	if (!markdown.trim()) throw invalid("args", "Empty dream.");
	const id = hash(spell);
	const made = await makeThing(
		things,
		DocumentKind,
		{
			workspace: session as unknown as WorkspaceId,
			name: dreamName(
				date(Date.now()),
				markdown.match(/^# +(.+)$/m)?.[1] ?? "",
			),
			input: { markdown },
			by: { kind: "plugin", plugin: discaPlugin.name },
			key: discaPlugin.id("dream") + ":" + session + ":" + id,
		},
		ctx,
	);
	return made.thing;
}
