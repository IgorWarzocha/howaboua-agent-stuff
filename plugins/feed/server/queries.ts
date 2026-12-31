// Read queries: timeline, thread, search, mentions, notifications, bookmarks, mutes, media.
import {
	and,
	type EpochMs,
	epochNow,
	epochOf,
	eq,
	gt,
	inArray,
	invalid,
	lt,
	lte,
	ne,
	or,
	query,
	type Static,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	type Actor,
	DEFAULT_PAGE_LIMIT,
	type MarkNotificationsRead,
	MAX_PAGE_LIMIT,
	type MediaRef,
	type MuteItem,
	type NotificationKind,
	type TimelineTab,
} from "../contract.ts";
import type { RoamContext } from "../plugin.ts";
import { AccessChecker, type FeedCaller } from "./access.ts";
import {
	actorMutes,
	allKnownActors,
	maintainNotifications,
	resolveMutes,
} from "./actors.ts";
import {
	branchDescendants,
	hydratePosts,
	threadDescendants,
} from "./hydrate.ts";
import { authorizeMedia } from "./media-access.ts";
import { readMediaFile } from "./media.ts";
import { resolveOriginalPost } from "./original-post.ts";
import { decodeCursor, encodeCursor } from "./parse.ts";
import {
	BookmarksTable,
	FollowsTable,
	NotificationsTable,
	PostsTable,
	ReactionsTable,
} from "./tables.ts";
import {
	optStr,
	optWs,
	type PostRow,
	safeJson,
	type StoreEnv,
} from "./types.ts";

const newestPosts = query(PostsTable)
	.where((r) => eq(r.deleted, false))
	.orderBy((r) => r.createdAt, "desc")
	.orderBy((r) => r.id, "desc");

function postsBefore(before?: string) {
	const cursor = decodeCursor(before);
	if (!cursor) return newestPosts;
	const at = epochOf(cursor.createdAt);
	return newestPosts.where((r) =>
		or(lt(r.createdAt, at), and(eq(r.createdAt, at), lt(r.id, cursor.id))),
	);
}

function isMuted(
	row: PostRow,
	mutes: Awaited<ReturnType<typeof resolveMutes>>,
	tags = safeJson<string[]>(row.tagsJson, []),
) {
	return (
		mutes.actors.has(row.authorId) ||
		(!!row.workspace && mutes.workspaces.has(row.workspace)) ||
		tags.some((tag) => mutes.tags.has(tag.toLowerCase()))
	);
}

async function visibleOriginal(
	env: StoreEnv,
	id: string,
	access: AccessChecker,
	mutes: Awaited<ReturnType<typeof resolveMutes>>,
	ctx: RoamContext,
) {
	const original = await env.tables.posts.get({ id }, ctx);
	return (
		!!original &&
		!original.deleted &&
		!isMuted(original, mutes) &&
		access.canReadWorkspace(optWs(original.workspace))
	);
}

export async function queryUnavailablePosts(
	env: StoreEnv,
	caller: FeedCaller,
	viewerId: string,
	ids: readonly string[],
	ctx: RoamContext,
) {
	const access = new AccessChecker(caller, env.runtime(), ctx);
	const [rows, mutes] = await env.tx(
		(tx) =>
			Promise.all([
				Promise.all(ids.map((id) => tx.get(env.tables.posts, { id }))),
				resolveMutes(env, tx, viewerId),
			]),
		ctx,
	);
	const unavailable: string[] = [];
	for (const [i, row] of rows.entries()) {
		if (
			!row ||
			row.deleted ||
			isMuted(row, mutes) ||
			!(await access.canReadWorkspace(optWs(row.workspace)))
		) {
			unavailable.push(ids[i]!);
		}
	}
	return unavailable;
}

export async function queryReactionNames(
	env: StoreEnv,
	caller: FeedCaller,
	viewerId: string,
	postId: string,
	ctx: RoamContext,
) {
	if (!(await queryCanReadPost(env, caller, viewerId, postId, ctx))) return [];
	const byActor = await env.tx(async (tx) => {
		const muted = await resolveMutes(env, tx, viewerId);
		const groups = new Map<string, string[]>();
		const reactions = query(ReactionsTable)
			.where((r) => eq(r.postId, postId))
			.orderBy((r) => r.key, "asc");
		for await (const row of tx.rows(env.tables.reactions, reactions)) {
			if (muted.actors.has(row.actorId)) continue;
			const emojis = groups.get(row.actorId) ?? [];
			emojis.push(row.emoji);
			groups.set(row.actorId, emojis);
		}
		return groups;
	}, ctx);
	if (!byActor.size) return [];
	const actors = await allKnownActors(env, viewerId, ctx, false, caller);
	return actors.flatMap(({ id, name, handle }) => {
		const emojis = byActor.get(id);
		return emojis ? [{ name, handle, emojis }] : [];
	});
}

export async function queryCanReadPost(
	env: StoreEnv,
	caller: FeedCaller,
	viewerId: string,
	postId: string,
	ctx: RoamContext,
): Promise<boolean> {
	const [row, mutes] = await env.tx(
		(tx) =>
			Promise.all([
				tx.get(env.tables.posts, { id: postId }),
				resolveMutes(env, tx, viewerId),
			]),
		ctx,
	);
	if (!row || row.deleted || isMuted(row, mutes)) return false;
	const access = new AccessChecker(caller, env.runtime(), ctx);
	return access.canReadWorkspace(optWs(row.workspace));
}

export async function queryTimeline(
	env: StoreEnv,
	caller: FeedCaller,
	viewerId: string,
	args: {
		tab: Static<typeof TimelineTab>;
		workspace?: WorkspaceId;
		tag?: string;
		actorId?: string;
		includeReplies?: boolean;
		before?: string;
		limit?: number;
	},
	ctx: RoamContext,
) {
	const limit = Math.min(args.limit ?? DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT);
	const access = new AccessChecker(caller, env.runtime(), ctx);

	const scopedToProject =
		args.tab === "project" || (args.tab === "tag" && !!args.workspace);
	if (scopedToProject && args.workspace) {
		if (!(await access.canReadWorkspace(args.workspace))) {
			return { posts: [], nextCursor: null, latestAt: epochOf(0) };
		}
	}

	const { latestAt, mutes, followSet } = await env.tx(async (tx) => {
		// latestAt tracks the whole feed, independent of the page and tab.
		const head = await tx.page(env.tables.posts, newestPosts, 1);
		const mutes = await resolveMutes(env, tx, viewerId);
		const followSet = new Set<string>();
		if (args.tab === "following") {
			const follows = query(FollowsTable).where((r) =>
				eq(r.followerId, viewerId),
			);
			for await (const f of tx.rows(env.tables.follows, follows)) {
				followSet.add(f.followeeId);
			}
		}
		return {
			latestAt: head.items[0]?.createdAt ?? epochOf(0),
			mutes,
			followSet,
		};
	}, ctx);

	if (args.tab === "following" && !followSet.size) {
		return { posts: [], nextCursor: null, latestAt };
	}
	let candidates = postsBefore(args.before);
	if (!args.includeReplies) {
		candidates = candidates.where((r) => eq(r.replyTo, ""));
	}
	if (scopedToProject) {
		candidates = candidates.where((r) => eq(r.workspace, args.workspace ?? ""));
	}
	if (args.tab === "profile" || (args.tab === "media" && args.actorId)) {
		candidates = candidates.where((r) => eq(r.authorId, args.actorId ?? ""));
	}

	const targetTag = args.tag?.toLowerCase().replace(/^#/, "");
	const matched: PostRow[] = [];
	for await (const row of env.tables.posts.rows(candidates, ctx)) {
		const tags = safeJson<string[]>(row.tagsJson, []);
		if (isMuted(row, mutes, tags)) continue;

		if (args.tab === "following" && !followSet.has(row.authorId)) continue;
		if (args.tab === "media") {
			const media = safeJson<MediaRef[]>(row.mediaJson, []);
			if (media.length === 0 && !row.cardJson) continue;
		}
		if (args.tab === "tag" && (!targetTag || !tags.includes(targetTag))) {
			continue;
		}
		if (!(await access.canReadWorkspace(optWs(row.workspace)))) continue;
		if (
			row.repostOf &&
			!(await visibleOriginal(env, row.repostOf, access, mutes, ctx))
		)
			continue;
		matched.push(row);
		if (matched.length > limit) break;
	}

	const hasMore = matched.length > limit;
	const pageRows = hasMore ? matched.slice(0, limit) : matched;
	const last = pageRows[pageRows.length - 1];
	const posts = await hydratePosts(
		env,
		pageRows,
		viewerId,
		access,
		ctx,
		(ref) => isMuted(ref, mutes),
	);
	return {
		posts,
		nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
		latestAt,
	};
}

export async function queryThread(
	env: StoreEnv,
	caller: FeedCaller,
	viewerId: string,
	postId: string,
	ctx: RoamContext,
) {
	const access = new AccessChecker(caller, env.runtime(), ctx);
	const { target, parents, replies, ancestorIds } = await env.tx(async (tx) => {
		const requested = await tx.get(env.tables.posts, { id: postId });
		if (!requested || (requested.deleted && requested.repostOf))
			throw invalid("args", "Post not found");
		if (!(await access.canReadWorkspace(optWs(requested.workspace)))) {
			throw invalid("args", "You do not have access to this post");
		}
		const target = await resolveOriginalPost(env, tx, requested);
		const parents: PostRow[] = [];
		let cur = target.replyTo;
		const seen = new Set<string>([target.id]);
		while (cur && !seen.has(cur) && parents.length < 30) {
			seen.add(cur);
			const p = (await tx.get(env.tables.posts, { id: cur })) as
				| PostRow
				| undefined;
			if (!p) break;
			parents.unshift(p);
			cur = p.replyTo;
		}
		return {
			target,
			parents,
			replies: target.rootId
				? await branchDescendants(env, tx, target, access)
				: await threadDescendants(env, tx, target.id),
			ancestorIds: seen,
		};
	}, ctx);

	const visibleParents: PostRow[] = [];
	for (const p of parents) {
		if (await access.canReadWorkspace(optWs(p.workspace))) {
			visibleParents.push(p);
		}
	}
	const byParent = new Map<string, PostRow[]>();
	for (const r of replies) {
		if (!r.replyTo || ancestorIds.has(r.id)) continue;
		if (!(await access.canReadWorkspace(optWs(r.workspace)))) continue;
		const list = byParent.get(r.replyTo) ?? [];
		list.push(r);
		byParent.set(r.replyTo, list);
	}
	const visibleReplies: PostRow[] = [];
	const visited = new Set<string>([target.id, ...ancestorIds]);
	const walk = (parentId: string) => {
		for (const child of byParent.get(parentId) ?? []) {
			if (visited.has(child.id)) continue;
			visited.add(child.id);
			if (!child.deleted) visibleReplies.push(child);
			walk(child.id);
		}
	};
	walk(target.id);
	if (caller.kind === "person") {
		const viewedIds = new Set<string>([
			target.id,
			...visibleReplies.map((r) => r.id),
		]);
		const cleared = await env.tx(async (tx) => {
			const { items } = await tx.page(
				env.tables.notifs,
				query(NotificationsTable)
					.where((r) => and(eq(r.recipientId, viewerId), eq(r.read, false)))
					.orderBy((r) => r.createdAt, "desc"),
				200,
			);
			let count = 0;
			for (const item of items) {
				if (item.postId && viewedIds.has(item.postId)) {
					tx.update(
						env.tables.notifs,
						{ id: item.id },
						{ read: true, readAt: epochNow() },
					);
					count += 1;
				}
			}
			return count;
		}, ctx);
		if (cleared > 0) {
			await env.emitUnread(viewerId, ctx);
			env.bumpRevision();
		}
	}
	// Count from the same window we display. Ancestors have a wider scope.
	const thread = { rootId: target.rootId || target.id, replies };
	const [hp, hParents, hReplies] = await Promise.all([
		hydratePosts(env, [target], viewerId, access, ctx, undefined, thread),
		hydratePosts(env, visibleParents, viewerId, access, ctx),
		hydratePosts(env, visibleReplies, viewerId, access, ctx, undefined, thread),
	]);
	return { parents: hParents, post: hp[0]!, replies: hReplies };
}

export async function querySearch(
	env: StoreEnv,
	caller: FeedCaller,
	viewerId: string,
	args: { query: string; before?: string; limit?: number },
	ctx: RoamContext,
) {
	const needle = args.query.trim().toLowerCase();
	const limit = Math.min(args.limit ?? DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT);
	const access = new AccessChecker(caller, env.runtime(), ctx);
	const [allActors, mutes] = await Promise.all([
		allKnownActors(env, viewerId, ctx, false, caller),
		env.tx((tx) => resolveMutes(env, tx, viewerId), ctx),
	]);

	const matchedActors = needle
		? allActors.filter(
				(a) =>
					a.handle.toLowerCase().includes(needle) ||
					a.name.toLowerCase().includes(needle) ||
					a.about.toLowerCase().includes(needle),
			)
		: allActors;

	const matchedPosts: PostRow[] = [];
	for await (const row of env.tables.posts.rows(
		postsBefore(args.before),
		ctx,
	)) {
		if (needle) {
			const haystack =
				`${row.text} ${row.tagsJson} ${row.mentionsJson} ${row.authorJson}`.toLowerCase();
			if (!haystack.includes(needle)) continue;
		}
		if (isMuted(row, mutes)) continue;
		if (!(await access.canReadWorkspace(optWs(row.workspace)))) continue;
		if (
			row.repostOf &&
			!(await visibleOriginal(env, row.repostOf, access, mutes, ctx))
		)
			continue;
		matchedPosts.push(row);
		if (matchedPosts.length > limit) break;
	}
	const hasMore = matchedPosts.length > limit;
	const pageRows = hasMore ? matchedPosts.slice(0, limit) : matchedPosts;
	const last = pageRows[pageRows.length - 1];
	return {
		posts: await hydratePosts(env, pageRows, viewerId, access, ctx, (ref) =>
			isMuted(ref, mutes),
		),
		actors: matchedActors,
		nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
	};
}

async function replyParentsByViewer(
	env: StoreEnv,
	rows: readonly PostRow[],
	viewerId: string,
	ctx: RoamContext,
) {
	const ids = [...new Set(rows.map((row) => row.replyTo).filter(Boolean))];
	if (!ids.length) return new Set<string>();
	const parents = query(PostsTable).where((r) =>
		and(inArray(r.id, ids), eq(r.authorId, viewerId)),
	);
	const { items } = await env.tables.posts.page(parents, ids.length, ctx);
	return new Set(items.map((parent) => parent.id));
}

export async function queryMentions(
	env: StoreEnv,
	caller: FeedCaller,
	viewerId: string,
	args: { sinceMs?: number; limit?: number },
	ctx: RoamContext,
) {
	const limit = Math.min(args.limit ?? 20, MAX_PAGE_LIMIT);
	const sinceMs = args.sinceMs ?? 0;
	const known = await allKnownActors(env, viewerId, ctx, false, caller);
	const me = known.find((a) => a.id === viewerId);
	const myHandle = me?.handle.toLowerCase();
	const handleCollides =
		myHandle !== undefined &&
		known.filter((a) => a.handle.toLowerCase() === myHandle).length > 1;
	const access = new AccessChecker(caller, env.runtime(), ctx);

	const candidates = newestPosts.where((r) =>
		and(
			gt(r.createdAt, epochOf(sinceMs)),
			ne(r.authorId, viewerId),
			or(
				ne(r.replyTo, ""),
				ne(r.mentionActorsJson, "[]"),
				ne(r.mentionsJson, "[]"),
			),
		),
	);

	const matched: PostRow[] = [];
	let after: string | undefined;
	do {
		const page = await env.tables.posts.page(
			candidates,
			MAX_PAGE_LIMIT,
			ctx,
			after ? { after } : {},
		);
		const parents = await replyParentsByViewer(env, page.items, viewerId, ctx);
		for (const row of page.items) {
			const actors = safeJson<string[]>(row.mentionActorsJson, []);
			const mentioned =
				actors.includes(viewerId) ||
				(actors.length === 0 &&
					!handleCollides &&
					myHandle !== undefined &&
					safeJson<string[]>(row.mentionsJson, []).includes(myHandle));
			if (!mentioned && !parents.has(row.replyTo)) continue;
			if (!(await access.canReadWorkspace(optWs(row.workspace)))) continue;
			matched.push(row);
			if (matched.length >= limit) break;
		}
		after = page.next;
	} while (after && matched.length < limit);
	return { posts: await hydratePosts(env, matched, viewerId, access, ctx) };
}

export async function queryNotifications(
	env: StoreEnv,
	personId: string,
	args: { before?: string; limit?: number },
	ctx: RoamContext,
) {
	const limit = Math.min(args.limit ?? DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT);
	const cursor = decodeCursor(args.before);
	let q = query(NotificationsTable)
		.where((r) => eq(r.recipientId, personId))
		.orderBy((r) => r.createdAt, "desc")
		.orderBy((r) => r.id, "desc");
	if (cursor) {
		const at = epochOf(cursor.createdAt);
		q = q.where((r) =>
			or(lt(r.createdAt, at), and(eq(r.createdAt, at), lt(r.id, cursor.id))),
		);
	}
	const items = await env.tx(async (tx) => {
		const cutoff = await maintainNotifications(env, tx, personId);
		const visible = q.where((r) =>
			or(eq(r.read, false), eq(r.readAt, 0), gt(r.readAt, cutoff)),
		);
		return (await tx.page(env.tables.notifs, visible, limit + 1)).items;
	}, ctx);
	const hasMore = items.length > limit;
	const page = hasMore ? items.slice(0, limit) : items;
	const last = page[page.length - 1];
	return {
		items: page.map((r) => ({
			id: r.id,
			kind: r.kind as NotificationKind,
			actor: safeJson<Actor>(r.actorJson, {
				id: "unknown",
				kind: "person",
				handle: "unknown",
				name: "Unknown",
				about: "",
				face: "",
			}),
			postId: optStr(r.postId),
			postExcerpt: r.postExcerpt,
			read: r.read,
			createdAt: r.createdAt,
		})),
		nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
	};
}

export async function markNotificationsRead(
	env: StoreEnv,
	personId: string,
	{ upTo, includeOlder }: Static<typeof MarkNotificationsRead>,
	ctx: RoamContext,
): Promise<null> {
	const marked = await env.tx(async (tx) => {
		const boundary = await tx.get(env.tables.notifs, { id: upTo });
		if (!boundary || boundary.recipientId !== personId) return false;
		if (!includeOlder) {
			if (boundary.read) return false;
			tx.update(
				env.tables.notifs,
				{ id: upTo },
				{ read: true, readAt: epochNow() },
			);
		} else {
			// Match the list's order, including ties. New arrivals stay unread.
			tx.updateWhere(
				env.tables.notifs,
				(r) =>
					and(
						eq(r.recipientId, personId),
						eq(r.read, false),
						or(
							lt(r.createdAt, boundary.createdAt),
							and(eq(r.createdAt, boundary.createdAt), lte(r.id, boundary.id)),
						),
					),
				{ read: true, readAt: epochNow() },
			);
		}
		return true;
	}, ctx);
	if (marked) {
		await env.emitUnread(personId, ctx);
		env.bumpRevision();
	}
	return null;
}

export async function queryBookmarks(
	env: StoreEnv,
	caller: FeedCaller,
	viewerId: string,
	args: { before?: string; limit?: number },
	ctx: RoamContext,
) {
	const limit = Math.min(args.limit ?? DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT);
	const batchSize = Math.max(limit * 2, 50);
	let cur = decodeCursor(args.before);
	const access = new AccessChecker(caller, env.runtime(), ctx);
	const visible: { createdAt: EpochMs; id: string; post: PostRow }[] = [];

	while (visible.length <= limit) {
		const batch = await env.tx(async (tx) => {
			let q = query(BookmarksTable)
				.where((r) => eq(r.actorId, viewerId))
				.orderBy((r) => r.createdAt, "desc")
				.orderBy((r) => r.postId, "desc");
			const cursor = cur;
			if (cursor) {
				const at = epochOf(cursor.createdAt);
				q = q.where((r) =>
					or(
						lt(r.createdAt, at),
						and(eq(r.createdAt, at), lt(r.postId, cursor.id)),
					),
				);
			}
			const { items } = await tx.page(env.tables.bookmarks, q, batchSize);
			const loaded: {
				createdAt: EpochMs;
				id: string;
				post: PostRow | undefined;
			}[] = [];
			for (const b of items) {
				const post = (await tx.get(env.tables.posts, {
					id: b.postId,
				})) as PostRow | undefined;
				loaded.push({
					createdAt: b.createdAt,
					id: b.postId,
					post: post && !post.deleted ? post : undefined,
				});
			}
			return { count: items.length, loaded };
		}, ctx);

		for (const item of batch.loaded) {
			if (
				item.post &&
				(await access.canReadWorkspace(optWs(item.post.workspace)))
			) {
				visible.push({
					createdAt: item.createdAt,
					id: item.id,
					post: item.post,
				});
				if (visible.length > limit) break;
			}
		}

		const tail = batch.loaded[batch.loaded.length - 1];
		if (batch.count < batchSize || !tail) break;
		cur = { createdAt: tail.createdAt, id: tail.id };
	}

	const hasMore = visible.length > limit;
	const page = hasMore ? visible.slice(0, limit) : visible;
	const last = page[page.length - 1];
	const posts = await hydratePosts(
		env,
		page.map((row) => row.post),
		viewerId,
		access,
		ctx,
	);
	return {
		// Pagination follows the bookmark's timestamp, not the post's publication date.
		items: page.map(({ id, createdAt }, index) => ({
			id,
			createdAt,
			post: posts[index]!,
		})),
		nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
	};
}

export async function queryMutes(
	env: StoreEnv,
	actorId: string,
	ctx: RoamContext,
): Promise<MuteItem[]> {
	return env.tx(async (tx) => {
		const items: MuteItem[] = [];
		for await (const m of actorMutes(env, tx, actorId)) {
			items.push({
				targetKind: m.targetKind as MuteItem["targetKind"],
				targetId: m.targetId,
			});
		}
		return items;
	}, ctx);
}

export async function queryMediaRecord(
	env: StoreEnv,
	caller: FeedCaller,
	viewerId: string,
	id: string,
	ctx: RoamContext,
	postId?: string,
): Promise<{
	id: string;
	mime: string;
	alt: string;
	size: number;
	data: Uint8Array;
}> {
	const media = await authorizeMedia(
		env,
		caller,
		viewerId,
		new Set([id]),
		ctx,
		postId,
	);
	const data = await readMediaFile(env.runtime().dataDir, id);
	return { ...media.get(id)!, data };
}

export async function queryMedia(
	env: StoreEnv,
	caller: FeedCaller,
	viewerId: string,
	id: string,
	ctx: RoamContext,
): Promise<Uint8Array> {
	return (await queryMediaRecord(env, caller, viewerId, id, ctx)).data;
}
