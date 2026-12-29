import type { EpochMs, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Actor } from "../contract.ts";
import { isReservedMentionGroupHandle } from "../mention-groups.ts";
import type { RoamContext } from "../plugin.ts";
import type { FeedCaller } from "./access.ts";
import { allKnownActors } from "./actors.ts";
import { expandMentionGroups } from "./mention-groups.ts";
import { queryCanReadPost } from "./queries.ts";
import { safeJson, type PostRow, type StoreEnv } from "./types.ts";

// Only direct mentions own profile links. Group members are notification
// recipients, not candidates for a link, even when their handles coincide.
type Links = Map<string, string[]>;

function linksFor(row: PostRow): Links {
	if (row.mentionLinksJson)
		return new Map(safeJson<[string, string[]][]>(row.mentionLinksJson, []));
	const handles = safeJson<string[]>(row.mentionsJson, []);
	const ids = safeJson<string[]>(row.mentionActorsJson, []);
	// A flat legacy recipient list cannot distinguish multiple handles.
	const links: Links = new Map();
	if (!ids.length) return links;
	for (const handle of handles) {
		if (!isReservedMentionGroupHandle(handle))
			links.set(handle, handles.length === 1 ? ids : []);
	}
	return links;
}

export async function resolvePostMentions(
	env: StoreEnv,
	known: readonly Actor[],
	handles: readonly string[],
	picks: readonly string[] | undefined,
	workspace: WorkspaceId | null,
	ctx: RoamContext,
	previous?: PostRow,
) {
	if (!handles.length) return { mentionTargets: [], mentionLinksJson: "[]" };
	const byId = new Map(known.map((actor) => [actor.id, actor]));
	const requested = new Set(handles);
	const links: Links = new Map();
	let stale = false;
	for (const id of new Set(picks)) {
		const handle = byId.get(id)?.handle.toLowerCase();
		// Picks carry IDs only. A stale one cannot safely fall back to any handle.
		if (!handle || !requested.has(handle)) {
			stale = true;
			continue;
		}
		links.set(handle, [...(links.get(handle) ?? []), id]);
	}
	if (previous && !stale) {
		for (const [handle, ids] of linksFor(previous)) {
			if (requested.has(handle) && !links.has(handle)) links.set(handle, ids);
		}
	}
	const groups = await expandMentionGroups(
		env,
		known,
		stale ? [] : handles,
		new Set(links.keys()),
		workspace,
		ctx,
	);
	const unique = new Map<string, Actor | null>();
	for (const actor of known) {
		const handle = actor.handle.toLowerCase();
		unique.set(handle, unique.has(handle) ? null : actor);
	}
	const targets = new Map<string, Actor>();
	for (const handle of handles) {
		if (groups.matchedHandles.has(handle)) continue;
		if (!links.has(handle)) {
			const actor = unique.get(handle);
			// Keep unresolved handles unresolved on unrelated edits.
			links.set(handle, !stale && actor ? [actor.id] : []);
		}
		for (const id of links.get(handle) ?? []) {
			const actor = byId.get(id);
			if (actor?.handle.toLowerCase() === handle) targets.set(id, actor);
		}
	}
	for (const actor of groups.targets) targets.set(actor.id, actor);
	return {
		mentionTargets: [...targets.values()],
		mentionLinksJson: JSON.stringify([...links]),
	};
}

// Resolve on click, not during hydration: neither a hidden session ID nor
// a group's membership should be sent to every reader of the post.
export async function mentionTarget(
	env: StoreEnv,
	caller: FeedCaller,
	viewerId: string,
	{
		postId,
		handle,
		editedAt,
	}: { postId: string; handle: string; editedAt?: EpochMs },
	ctx: RoamContext,
) {
	const lower = handle.toLowerCase();
	if (
		isReservedMentionGroupHandle(lower) ||
		!(await queryCanReadPost(env, caller, viewerId, postId, ctx))
	)
		return null;
	const actors = await allKnownActors(
		env,
		viewerId,
		ctx,
		false,
		caller,
		"navigation",
	);
	const [row, edit] = await env.tx(
		(tx) =>
			Promise.all([
				tx.get(env.tables.posts, { id: postId }),
				tx.get(env.tables.edits, { postId }),
			]),
		ctx,
	);
	if (
		!row ||
		row.deleted ||
		edit?.editedAt !== editedAt ||
		!safeJson<string[]>(row.mentionsJson, []).includes(lower)
	)
		return null;
	const matches = actors.filter(
		(actor) => actor.handle.toLowerCase() === lower,
	);
	if (!row.mentionLinksJson && row.mentionActorsJson === "[]")
		return matches.length === 1 ? matches[0]!.id : null;
	const ids = linksFor(row).get(lower);
	if (ids?.length !== 1) return null;
	const id = ids[0]!;
	return matches.some((actor) => actor.id === id) ? id : null;
}
