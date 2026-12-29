// Hydrates raw SQLite post rows into API Post and PostSummary objects.
import {
	and,
	type EpochMs,
	eq,
	query,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import type {
	Actor,
	CardAttachment,
	LinkAttachment,
	MediaRef,
	PollSpec,
	Post,
	PostSummary,
	ReactionSummary,
} from "../contract.ts";
import type { RoamContext } from "../plugin.ts";
import type { AccessChecker } from "./access.ts";
import { PollVotesTable, PostsTable, ReactionsTable } from "./tables.ts";
import {
	optEntry,
	optSession,
	optStr,
	optWs,
	type PostRow,
	safeJson,
	type StoreEnv,
} from "./types.ts";

export async function tallyReposts(
	env: StoreEnv,
	tx: Tx,
	postId: string,
	viewerId: string,
) {
	const live = query(PostsTable)
		.where((r) => and(eq(r.repostOf, postId), eq(r.deleted, false)))
		.orderBy((r) => r.createdAt, "desc");
	let count = 0;
	let active: { id: string } | undefined;
	for await (const row of tx.rows(env.tables.posts, live)) {
		count++;
		if (row.authorId === viewerId) active = row;
	}
	return { count, active };
}

export async function tallyReactions(
	env: StoreEnv,
	tx: Tx,
	postId: string,
	viewerId: string,
	change?: { emoji: string; added: boolean },
): Promise<ReactionSummary[]> {
	const totals = new Map<string, { count: number; mine: boolean }>();
	const reactions = query(ReactionsTable)
		.where((r) => eq(r.postId, postId))
		.orderBy((r) => r.key, "asc");
	for await (const row of tx.rows(env.tables.reactions, reactions)) {
		const mine = row.actorId === viewerId;
		if (mine && row.emoji === change?.emoji) continue;
		const total = totals.get(row.emoji) ?? { count: 0, mine: false };
		total.count++;
		total.mine ||= mine;
		totals.set(row.emoji, total);
	}
	if (change?.added) {
		const count = totals.get(change.emoji)?.count ?? 0;
		totals.set(change.emoji, { count: count + 1, mine: true });
	}
	return Array.from(totals, ([emoji, total]) => ({ emoji, ...total }));
}

export async function tallyPoll(
	env: StoreEnv,
	tx: Tx,
	postId: string,
	viewerId: string,
	replacement?: string[],
) {
	const counts: Record<string, number> = {};
	const mine: string[] = [];
	const votes = query(PollVotesTable)
		.where((r) => eq(r.postId, postId))
		.orderBy((r) => r.key, "asc");
	for await (const v of tx.rows(env.tables.votes, votes)) {
		if (v.actorId === viewerId) {
			// Transaction reads see the previous ballot, not the staged writes.
			if (replacement) continue;
			mine.push(v.optionId);
		}
		counts[v.optionId] = (counts[v.optionId] ?? 0) + 1;
	}
	for (const id of replacement ?? []) {
		counts[id] = (counts[id] ?? 0) + 1;
	}
	return { counts, mine: replacement ?? mine };
}

function rowToSummary(
	row: PostRow,
	workspaceName: string | undefined,
	editedAt: EpochMs | undefined,
): PostSummary {
	const author = safeJson<Actor>(row.authorJson, {
		id: row.authorId,
		kind: row.authorKind as Actor["kind"],
		handle: row.authorId,
		name: row.authorId,
		about: "",
		face: "",
	});
	return {
		id: row.id,
		createdAt: row.createdAt,
		...(editedAt !== undefined ? { editedAt } : {}),
		workspace: optWs(row.workspace),
		...(workspaceName ? { workspaceName } : {}),
		sourceSession: optSession(row.sourceSession),
		sourceEntry: optEntry(row.sourceEntry),
		author,
		text: row.deleted ? "" : row.text,
		media: row.deleted ? [] : safeJson<MediaRef[]>(row.mediaJson, []),
		card: row.deleted
			? null
			: safeJson<CardAttachment | null>(row.cardJson, null),
		poll: row.deleted ? null : safeJson<PollSpec | null>(row.pollJson, null),
		links: row.deleted ? [] : safeJson<LinkAttachment[]>(row.linksJson, []),
		deleted: row.deleted,
	};
}

export async function threadDescendants(
	env: StoreEnv,
	tx: Tx,
	rootId: string,
): Promise<PostRow[]> {
	// Deleted rows connect live replies to their ancestors but don't consume the reply limit.
	const rows: PostRow[] = [];
	let live = 0;
	const descendants = query(PostsTable)
		.where((r) => eq(r.rootId, rootId))
		.orderBy((r) => r.createdAt, "asc");
	for await (const row of tx.rows(env.tables.posts, descendants)) {
		rows.push(row as PostRow);
		if (!row.deleted && ++live === 500) break;
	}
	return rows;
}

export async function hydratePosts(
	env: StoreEnv,
	rows: readonly PostRow[],
	viewerId: string,
	access: AccessChecker,
	ctx: RoamContext,
	muted?: (ref: PostRow) => boolean,
): Promise<Post[]> {
	if (rows.length === 0) return [];
	const hydrated = await env.tx(async (tx) => {
		const refIds = new Set<string>();
		const refRows = new Map<string, PostRow>();
		const editedAtMap = new Map<string, EpochMs>();
		const loadRef = async (id: string) => {
			if (refIds.has(id)) return;
			refIds.add(id);
			const [found, editRow] = await Promise.all([
				tx.get(env.tables.posts, { id }),
				tx.get(env.tables.edits, { postId: id }),
			]);
			if (found && !muted?.(found)) refRows.set(id, found);
			if (editRow) editedAtMap.set(id, editRow.editedAt);
		};

		const replyTargets = new Map<string, PostRow>();
		const descendantsByRoot = new Map<string, PostRow[]>();

		const repostCounts = new Map<string, number>();
		const quoteCounts = new Map<string, number>();
		const reactionsMap = new Map<string, ReactionSummary[]>();
		const pollCountsMap = new Map<string, Record<string, number>>();
		const myVotesMap = new Map<string, string[]>();
		const bookmarkedSet = new Set<string>();
		const repostedSet = new Set<string>();

		for (const row of rows) {
			const postId = row.id;
			const targetId = row.repostOf || postId;
			if (row.repostOf) await loadRef(row.repostOf);
			const original = row.repostOf ? refRows.get(row.repostOf) : row;
			if (original) {
				if (!row.deleted && !original.deleted && original.quoteOf) {
					await loadRef(original.quoteOf);
				}
				replyTargets.set(original.id, original);
				const rootId = original.rootId || original.id;
				if (!descendantsByRoot.has(rootId)) {
					descendantsByRoot.set(
						rootId,
						await threadDescendants(env, tx, rootId),
					);
				}
			}
			const [reacts, votes, bmark, reposts, quotes, editRow] =
				await Promise.all([
					tallyReactions(env, tx, targetId, viewerId),
					original?.pollJson && !original.deleted
						? tallyPoll(env, tx, original.id, viewerId)
						: undefined,
					tx.get(env.tables.bookmarks, { key: `${viewerId}:${targetId}` }),
					tallyReposts(env, tx, targetId, viewerId),
					tx.page(
						env.tables.posts,
						query(PostsTable)
							.where((r) => and(eq(r.quoteOf, targetId), eq(r.deleted, false)))
							.orderBy((r) => r.createdAt, "desc"),
						200,
					),
					tx.get(env.tables.edits, { postId }),
				]);
			if (editRow) editedAtMap.set(postId, editRow.editedAt);
			repostCounts.set(postId, reposts.count);
			quoteCounts.set(postId, quotes.items.length);
			if (reposts.active) {
				repostedSet.add(postId);
			}
			if (bmark) bookmarkedSet.add(postId);

			reactionsMap.set(postId, reacts);

			if (votes) {
				pollCountsMap.set(postId, votes.counts);
				myVotesMap.set(postId, votes.mine);
			}
		}

		return {
			refRows,
			editedAtMap,
			replyTargets,
			descendantsByRoot,
			repostCounts,
			quoteCounts,
			reactionsMap,
			pollCountsMap,
			myVotesMap,
			bookmarkedSet,
			repostedSet,
		};
	}, ctx);

	// Count all visible non-deleted descendant replies in each post's subtree so reply counters match ThreadView.
	const replyCounts = new Map<string, number>();
	for (const [rootId, threadRows] of hydrated.descendantsByRoot) {
		const byParent = new Map<string, PostRow[]>();
		for (const child of threadRows) {
			if (!child.replyTo) continue;
			if (!(await access.canReadWorkspace(optWs(child.workspace)))) continue;
			const list = byParent.get(child.replyTo) ?? [];
			list.push(child);
			byParent.set(child.replyTo, list);
		}
		const countSubtree = (id: string, seen: Set<string>): number => {
			let total = 0;
			for (const child of byParent.get(id) ?? []) {
				if (seen.has(child.id)) continue;
				seen.add(child.id);
				if (!child.deleted) total++;
				total += countSubtree(child.id, seen);
			}
			return total;
		};
		for (const row of hydrated.replyTargets.values()) {
			if ((row.rootId || row.id) !== rootId) continue;
			replyCounts.set(row.id, countSubtree(row.id, new Set([row.id])));
		}
	}

	const out: Post[] = [];
	for (const row of rows) {
		const workspace = optWs(row.workspace);
		const workspaceName = await access.workspaceName(workspace);
		const author = safeJson<Actor>(row.authorJson, {
			id: row.authorId,
			kind: row.authorKind as Actor["kind"],
			handle: row.authorId,
			name: row.authorId,
			about: "",
			face: "",
		});
		let quoteId = row.repostOf ? "" : row.quoteOf;
		let repostedPost: PostSummary | null = null;
		if (row.repostOf) {
			const ref = hydrated.refRows.get(row.repostOf);
			if (ref && (await access.canReadWorkspace(optWs(ref.workspace)))) {
				quoteId = ref.deleted ? "" : ref.quoteOf;
				repostedPost = rowToSummary(
					ref,
					await access.workspaceName(optWs(ref.workspace)),
					hydrated.editedAtMap.get(ref.id),
				);
			}
		}
		let quotedPost: PostSummary | null = null;
		if (!row.deleted && quoteId) {
			const ref = hydrated.refRows.get(quoteId);
			if (ref && (await access.canReadWorkspace(optWs(ref.workspace)))) {
				quotedPost = rowToSummary(
					ref,
					await access.workspaceName(optWs(ref.workspace)),
					hydrated.editedAtMap.get(ref.id),
				);
			}
		}
		const reactions =
			row.repostOf && (!repostedPost || repostedPost.deleted)
				? []
				: (hydrated.reactionsMap.get(row.id) ?? []);
		const poll = row.deleted
			? null
			: safeJson<PollSpec | null>(row.pollJson, null);
		const editedAt = hydrated.editedAtMap.get(row.id);
		out.push({
			id: row.id,
			createdAt: row.createdAt,
			...(editedAt !== undefined ? { editedAt } : {}),
			workspace,
			...(workspaceName ? { workspaceName } : {}),
			sourceSession: optSession(row.sourceSession),
			sourceEntry: optEntry(row.sourceEntry),
			author,
			text: row.deleted ? "" : row.text,
			replyTo: optStr(row.replyTo),
			rootId: optStr(row.rootId),
			quoteOf: optStr(row.quoteOf),
			quotedPost,
			repostOf: optStr(row.repostOf),
			repostedPost,
			mentions: row.deleted ? [] : safeJson<string[]>(row.mentionsJson, []),
			tags: row.deleted ? [] : safeJson<string[]>(row.tagsJson, []),
			media: row.deleted ? [] : safeJson<MediaRef[]>(row.mediaJson, []),
			card: row.deleted
				? null
				: safeJson<CardAttachment | null>(row.cardJson, null),
			poll,
			...(!row.deleted && (repostedPost?.poll || poll)
				? {
						pollCounts: hydrated.pollCountsMap.get(row.id) ?? {},
						myPollVotes: hydrated.myVotesMap.get(row.id) ?? [],
					}
				: {}),
			links: row.deleted ? [] : safeJson<LinkAttachment[]>(row.linksJson, []),
			replyCount:
				replyCounts.get(
					repostedPost && !repostedPost.deleted ? repostedPost.id : row.id,
				) ?? 0,
			repostCount: hydrated.repostCounts.get(row.id) ?? 0,
			quoteCount: hydrated.quoteCounts.get(row.id) ?? 0,
			reactions,
			bookmarked: hydrated.bookmarkedSet.has(row.id),
			reposted: hydrated.repostedSet.has(row.id),
			depth: row.depth,
			deleted: row.deleted,
		});
	}
	return out;
}
