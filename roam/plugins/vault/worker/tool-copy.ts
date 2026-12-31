import type { DefaultWriteScope, VaultSwitch } from "../contract.ts";

export const DESCRIPTION =
	"Cross-space knowledge graph over Roam Documents: search, graph, wikilink diagnostics, unlinked mentions, completions, transclusion embeds, and daily notes. Call {} for actions.";

export const STANDING =
	"vault: graph, search, diagnostics, mentions, embeds, and daily notes across Roam. {}→actions+args. Use native Roam document tools to read, edit, or delete notes.";

export const NOTE_GUIDANCE =
	"New or revised notes: reuse Vault topics and tags. Link related notes with [[wikilinks]].";

export function formatDiscovery(
	disabled: ReadonlySet<string>,
	defaultScope: DefaultWriteScope,
	dailyFolder: string,
): string {
	const enabled = (sw: VaultSwitch) => !disabled.has(sw);
	const lines: string[] = [
		`vault actions (default write scope: ${defaultScope}; daily folder: ${dailyFolder}):`,
	];
	if (enabled("read")) {
		lines.push(
			'- list({ space?: "self"|"session"|"here"|"global"|"all"|<place name or id>, include_connected?: boolean }): notes, spaces, topic and tag counts, and types',
			"- search({ query, space?, include_connected?, tag?, type?, limit? }): search titles, aliases, tags, and body",
			"- graph({ space?, include_connected?, center_note_id?, depth?: 1..3, include_ghosts?: true, include_orphans?: true }): graph summary, hubs, orphans, and links",
			"- diagnose({ id? | path?, space? }): broken note links, missing #Headings, and missing ^block-ids with vault usage counts",
			"- unlinked_mentions({ id? | path?, space? }): plain-text mentions of a note's title or aliases not yet wrapped in [[...]]",
			'- complete({ query, mode?: "link"|"tag", from_note_id?, space? }): completions for notes, [[Note#Heading]], [[Note#^block]], #tags, and natural daily dates',
			"- embed({ target, subpath?, from_note_id?, space? }): extract a transcluded note, #Heading section, or ^block-id",
		);
	}
	if (enabled("write")) {
		lines.push(
			'- daily({ date?: "YYYY-MM-DD"|"today"|"tomorrow"|"next friday"|"in 3 days", space?, append? }): open, create, or append to a daily note',
			"- link_mention({ source_id, target_id, line, matched_text }): wrap an unlinked mention in [[Target]]",
		);
	}
	lines.push(
		'space: "self" = strictly your project + threads (no outside notes), "session" = this thread only, or pass a project/bot name like "Disca".',
		"Use native Roam document tools to read, write, edit, rename, or delete notes.",
	);
	return lines.join("\n");
}
