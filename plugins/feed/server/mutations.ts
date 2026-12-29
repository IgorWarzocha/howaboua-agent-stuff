// Write mutations: compose, repost, delete, reactions, bookmarks, follows, mutes, polls, media, cleanup.
import {
	and,
	epochNow,
	epochOf,
	eq,
	invalid,
	query,
	type SessionId,
	type Static,
	uuidv7,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type {
	Actor,
	ComposeInput,
	LinkAttachment,
	MediaRef,
	MuteItem,
	NotificationKind,
	PollSpec,
	Post,
	UploadMediaInput,
} from "../contract.ts";
import type { RoamContext } from "../plugin.ts";
import {
	AccessChecker,
	canActorReadWorkspace,
	type FeedCaller,
} from "./access.ts";
import { allKnownActors, createNotification } from "./actors.ts";
import { expandMentionGroups } from "./mention-groups.ts";
import {
	hydratePosts,
	tallyPoll,
	tallyReactions,
	tallyReposts,
} from "./hydrate.ts";
import { storeMediaFile } from "./media.ts";
import { extractMentions, extractTags } from "./parse.ts";
import { extractFirstUrl, unfurlLink } from "./unfurl.ts";
import { FollowsTable, MutesTable, PollVotesTable } from "./tables.ts";
import {
	type ActorIdentity,
	type ComposeMeta,
	optWs,
	type PostRow,
	safeJson,
	sessionActorId,
	type StoreEnv,
} from "./types.ts";

function resolveMentionActors(
	known: readonly Actor[],
	mentionHandles: readonly string[],
	explicitActorIds: readonly string[] | undefined,
	skipHandles?: ReadonlySet<string>,
): {
	readonly actors: Actor[];
	readonly explicitlyResolvedHandles: Set<string>;
} {
	if (mentionHandles.length === 0) {
		return { actors: [], explicitlyResolvedHandles: new Set() };
	}
	const handleSet = new Set(mentionHandles);
	const byId = new Map(known.map((actor) => [actor.id, actor]));
	const byHandle = new Map<string, Actor[]>();
	for (const actor of known) {
		const handle = actor.handle.toLowerCase();
		const list = byHandle.get(handle) ?? [];
		list.push(actor);
		byHandle.set(handle, list);
	}

	const resolved = new Map<string, Actor>();
	const explicitlyResolvedHandles = new Set<string>();
	for (const id of explicitActorIds ?? []) {
		const actor = byId.get(id);
		if (!actor) continue;
		const handle = actor.handle.toLowerCase();
		if (!handleSet.has(handle)) continue;
		resolved.set(actor.id, actor);
		explicitlyResolvedHandles.add(handle);
	}
	for (const handle of mentionHandles) {
		if (explicitlyResolvedHandles.has(handle) || skipHandles?.has(handle)) {
			continue;
		}
		const matches = byHandle.get(handle) ?? [];
		// Only auto-resolve unambiguous handles; colliding handles require an explicit target.
		if (matches.length === 1) {
			const actor = matches[0]!;
			resolved.set(actor.id, actor);
		}
	}
	return { actors: [...resolved.values()], explicitlyResolvedHandles };
}

async function resolveAllMentionTargets(
	env: StoreEnv,
	known: readonly Actor[],
	mentionHandles: readonly string[],
	explicitActorIds: readonly string[] | undefined,
	workspace: WorkspaceId | null,
	ctx: RoamContext,
): Promise<Actor[]> {
	if (mentionHandles.length === 0) return [];
	const explicitOverrideHandles = new Set<string>();
	const handleSet = new Set(mentionHandles);
	if (explicitActorIds?.length) {
		const byId = new Map(known.map((actor) => [actor.id, actor]));
		for (const id of explicitActorIds) {
			const handle = byId.get(id)?.handle.toLowerCase();
			// Picks carry IDs only. If one is stale, we cannot tell which
			// handle it belonged to, so only honor the remaining explicit picks.
			if (!handle || !handleSet.has(handle)) {
				return resolveMentionActors(
					known,
					mentionHandles,
					explicitActorIds,
					handleSet,
				).actors;
			}
			explicitOverrideHandles.add(handle);
		}
	}
	const groupResult = await expandMentionGroups(
		env,
		known,
		mentionHandles,
		explicitOverrideHandles,
		workspace,
		ctx,
	);
	const direct = resolveMentionActors(
		known,
		mentionHandles,
		explicitActorIds,
		groupResult.matchedHandles,
	);
	const merged = new Map<string, Actor>();
	for (const actor of direct.actors) merged.set(actor.id, actor);
	for (const actor of groupResult.targets) merged.set(actor.id, actor);
	return [...merged.values()];
}

export async function composePost(
	env: StoreEnv,
	caller: FeedCaller,
	author: ActorIdentity,
	input: Static<typeof ComposeInput>,
	meta: ComposeMeta,
	ctx: RoamContext,
): Promise<Post> {
	const access = new AccessChecker(caller, env.runtime(), ctx, {
		propagateErrors: true,
	});
	const readAccess = new AccessChecker(caller, env.runtime(), ctx);
	if (input.workspace) {
		if (!(await access.canReadWorkspace(input.workspace))) {
			throw invalid("args", "You do not have access to this workspace");
		}
	}
	const text = input.text.trim();
	const hasMedia = (input.media?.length ?? 0) > 0;
	const hasCard = !!input.card;
	const hasPoll = !!input.poll;
	if (!text && !hasMedia && !hasCard && !hasPoll && !input.quoteOf) {
		throw invalid("args", "Post cannot be empty");
	}
	if (input.card) {
		const validator = env.cardValidator();
		if (validator) {
			const errors = validator.validate(input.card.code);
			if (errors.length > 0) {
				throw invalid("args", `Invalid card: ${errors.join("; ")}`);
			}
		}
	}

	if (input.requestId) {
		const existingId = await env.tx(async (tx) => {
			const found = await tx.get(env.tables.dedupe, {
				requestId: input.requestId!,
			});
			return found?.postId;
		}, ctx);
		if (existingId) {
			const row = await env.tx(
				(tx) => tx.get(env.tables.posts, { id: existingId }),
				ctx,
			);
			if (row) {
				if (!(await access.canReadWorkspace(optWs(row.workspace)))) {
					throw invalid("args", "You do not have access to this workspace");
				}
				const [post] = await hydratePosts(
					env,
					[row as PostRow],
					author.id,
					readAccess,
					ctx,
				);
				if (post) return post;
			}
		}
	}

	const now = epochNow();
	const postId = uuidv7();
	const mentionHandles = extractMentions(text);
	const tags = extractTags(text);
	const mentionWorkspace =
		input.workspace ??
		(input.replyTo
			? await env.tx(async (tx) => {
					const parent = await tx.get(env.tables.posts, {
						id: input.replyTo!,
					});
					return parent ? optWs(parent.workspace) : null;
				}, ctx)
			: null);
	const known =
		mentionHandles.length > 0 || input.replyTo || input.quoteOf
			? await allKnownActors(env, author.id, ctx, false, caller)
			: [];
	const mentionTargets = await resolveAllMentionTargets(
		env,
		known,
		mentionHandles,
		input.mentionedActorIds,
		mentionWorkspace,
		ctx,
	);

	// Auto-unfurl the first pasted URL when no preview was attached yet (covers quick submits, bots, and routines).
	let links = [...(input.links ?? [])];
	if (
		!input.skipUnfurl &&
		!links.some((link) => link.kind === "url" && link.preview)
	) {
		const url = extractFirstUrl(text);
		if (url) {
			const unfurled = await unfurlLink(env, author.id, url, ctx).catch(
				() => null,
			);
			if (unfurled) {
				links = [...links.filter((l) => l.url !== unfurled.url), unfurled];
			}
		}
	}

	const pollSpec: PollSpec | undefined = input.poll
		? {
				...input.poll,
				...(input.poll.expiresAt === undefined &&
				input.poll.durationMinutes !== undefined
					? { expiresAt: epochOf(now + input.poll.durationMinutes * 60_000) }
					: {}),
			}
		: undefined;

	const { row, parentAuthorId, quotedAuthorId } = await env.tx(async (tx) => {
		let rootId = "";
		let depth = 0;
		let workspace = input.workspace ?? "";
		let parentAuthorId = "";
		let quotedAuthorId = "";

		if (input.replyTo) {
			const parent = await tx.get(env.tables.posts, { id: input.replyTo });
			if (!parent) throw invalid("args", "Reply target not found");
			if (!(await access.canReadWorkspace(optWs(parent.workspace)))) {
				throw invalid("args", "You do not have access to this post");
			}
			rootId = parent.rootId || parent.id;
			depth = parent.depth + 1;
			parentAuthorId = parent.authorId;
			if (!workspace) workspace = parent.workspace;
		}
		if (input.quoteOf) {
			const quoted = await tx.get(env.tables.posts, { id: input.quoteOf });
			if (!quoted) throw invalid("args", "Quoted post not found");
			if (!(await access.canReadWorkspace(optWs(quoted.workspace)))) {
				throw invalid("args", "You do not have access to this post");
			}
			quotedAuthorId = quoted.authorId;
		}

		const row: PostRow = {
			id: postId,
			createdAt: now,
			workspace,
			sourceSession: meta.sourceSession ?? author.session ?? "",
			sourceEntry: meta.sourceEntry ?? -1,
			authorId: author.id,
			authorKind: author.kind,
			authorJson: JSON.stringify({
				id: author.id,
				kind: author.kind,
				handle: author.handle,
				name: author.name,
				about: author.about,
				face: author.face,
				...(author.person ? { person: author.person } : {}),
				...(author.session ? { session: author.session } : {}),
				...(author.workspace ? { workspace: author.workspace } : {}),
			}),
			text,
			replyTo: input.replyTo ?? "",
			rootId,
			quoteOf: input.quoteOf ?? "",
			repostOf: "",
			mentionsJson: JSON.stringify(mentionHandles),
			mentionActorsJson: JSON.stringify(mentionTargets.map((a) => a.id)),
			tagsJson: JSON.stringify(tags),
			mediaJson: JSON.stringify(input.media ?? []),
			cardJson: input.card ? JSON.stringify(input.card) : "",
			pollJson: pollSpec ? JSON.stringify(pollSpec) : "",
			linksJson: JSON.stringify(links),
			depth,
			deleted: false,
		};
		tx.put(env.tables.posts, row);
		if (input.requestId) {
			tx.put(env.tables.dedupe, {
				requestId: input.requestId,
				postId,
				createdAt: now,
			});
		}
		return { row, parentAuthorId, quotedAuthorId };
	}, ctx);

	env.bumpRevision();

	const wakeTargets: {
		actorId: string;
		kind: "bot" | "guest";
		reason: "mention" | "reply" | "quote";
	}[] = [];
	const notified = new Set<string>();

	const targetWorkspace = optWs(row.workspace);
	const handleNotify = async (
		target: Actor | undefined,
		kind: NotificationKind,
	) => {
		if (!target || target.id === author.id || notified.has(target.id)) return;
		notified.add(target.id);
		if (
			targetWorkspace !== null &&
			!(await canActorReadWorkspace(
				target,
				targetWorkspace,
				env.runtime(),
				ctx,
			))
		) {
			return;
		}
		if (target.kind === "person") {
			await createNotification(env, target.id, kind, author, postId, text, ctx);
		} else if (target.kind === "guest") {
			await createNotification(env, target.id, kind, author, postId, text, ctx);
			if (kind === "mention" || kind === "reply" || kind === "quote") {
				wakeTargets.push({ actorId: target.id, kind: "guest", reason: kind });
			}
		} else if (
			target.kind === "bot" &&
			(kind === "mention" || kind === "reply" || kind === "quote")
		) {
			wakeTargets.push({ actorId: target.id, kind: "bot", reason: kind });
		}
	};

	if (parentAuthorId) {
		await handleNotify(
			known.find((a) => a.id === parentAuthorId),
			"reply",
		);
	}
	if (quotedAuthorId) {
		await handleNotify(
			known.find((a) => a.id === quotedAuthorId),
			"quote",
		);
	}
	for (const target of mentionTargets) {
		await handleNotify(target, "mention");
	}

	const liveCtx = env.getLiveCtx();
	if (meta.mayWakeAgents !== false && wakeTargets.length > 0 && liveCtx) {
		env.waker.enqueue(env, wakeTargets, row, author, liveCtx);
	}

	if (meta.mayWakeAgents !== false)
		await env.waker.mentions(env, mentionTargets, row, author, ctx);
	const [post] = await hydratePosts(env, [row], author.id, readAccess, ctx);
	return post!;
}

export async function editPost(
	env: StoreEnv,
	caller: FeedCaller,
	author: ActorIdentity,
	postId: string,
	rawText: string,
	mentionedActorIds: readonly string[] | undefined,
	ctx: RoamContext,
): Promise<Post> {
	const access = new AccessChecker(caller, env.runtime(), ctx);
	const existing = await env.tx(
		(tx) => tx.get(env.tables.posts, { id: postId }),
		ctx,
	);
	if (!existing || existing.deleted) {
		throw invalid("args", "Post not found");
	}
	if (existing.repostOf) {
		throw invalid("args", "Reposts cannot be edited");
	}
	if (caller.kind !== "server" && existing.authorId !== author.id) {
		throw invalid("args", "You can only edit your own posts");
	}
	if (!(await access.canReadWorkspace(optWs(existing.workspace)))) {
		throw invalid("args", "You do not have access to this post");
	}

	const text = rawText.trim();
	const hasMedia = safeJson<MediaRef[]>(existing.mediaJson, []).length > 0;
	const hasCard = Boolean(existing.cardJson);
	const hasPoll = Boolean(existing.pollJson);
	if (!text && !hasMedia && !hasCard && !hasPoll && !existing.quoteOf) {
		throw invalid("args", "Post cannot be empty");
	}

	const prevMentionHandles = new Set(
		safeJson<string[]>(existing.mentionsJson, []),
	);
	const prevMentionActors = new Set(
		safeJson<string[]>(existing.mentionActorsJson, []),
	);
	const mentionHandles = extractMentions(text);
	const tags = extractTags(text);
	const known =
		mentionHandles.length > 0
			? await allKnownActors(env, author.id, ctx, false, caller)
			: [];
	// Preserve previously resolved actor IDs for handles untouched by this edit.
	const overriddenHandles = new Set<string>();
	for (const id of mentionedActorIds ?? []) {
		const actor = known.find((a) => a.id === id);
		if (actor) overriddenHandles.add(actor.handle.toLowerCase());
	}
	const preservedExplicitIds = [...prevMentionActors].filter((id) => {
		const actor = known.find((a) => a.id === id);
		const handle = actor?.handle.toLowerCase();
		return (
			handle !== undefined &&
			mentionHandles.includes(handle) &&
			!overriddenHandles.has(handle)
		);
	});
	const mentionTargets = await resolveAllMentionTargets(
		env,
		known,
		mentionHandles,
		[...(mentionedActorIds ?? []), ...preservedExplicitIds],
		optWs(existing.workspace),
		ctx,
	);

	// Refresh URL preview if the first URL in the edited text changed.
	const existingLinks = safeJson<LinkAttachment[]>(existing.linksJson, []);
	const nonUrlLinks = existingLinks.filter((link) => link.kind !== "url");
	const existingUrlPreview = existingLinks.find(
		(link) => link.kind === "url" && link.preview,
	);
	const nextUrl = extractFirstUrl(text);
	let links = existingLinks;
	if (!nextUrl) {
		links = nonUrlLinks;
	} else if (
		!existingUrlPreview ||
		(existingUrlPreview.url !== nextUrl &&
			existingUrlPreview.preview?.url !== nextUrl)
	) {
		const unfurled = await unfurlLink(env, author.id, nextUrl, ctx).catch(
			() => null,
		);
		links = unfurled ? [...nonUrlLinks, unfurled] : nonUrlLinks;
	}

	const now = epochNow();
	const updated = await env.tx(async (tx) => {
		const current = await tx.get(env.tables.posts, { id: postId });
		if (!current || current.deleted) {
			throw invalid("args", "Post not found");
		}
		const patch = {
			text,
			mentionsJson: JSON.stringify(mentionHandles),
			mentionActorsJson: JSON.stringify(mentionTargets.map((a) => a.id)),
			tagsJson: JSON.stringify(tags),
			linksJson: JSON.stringify(links),
		};
		tx.update(env.tables.posts, { id: postId }, patch);
		tx.put(env.tables.edits, { postId, editedAt: now });
		return { ...(current as PostRow), ...patch };
	}, ctx);

	env.bumpRevision();

	// Notify/wake only actors newly targeted by this edit.
	const addedTargets = mentionTargets.filter(
		(target) =>
			!prevMentionActors.has(target.id) &&
			!(
				target.kind === "session" &&
				prevMentionHandles.has(target.handle) &&
				!mentionedActorIds?.includes(target.id)
			) &&
			!(
				prevMentionActors.size === 0 &&
				prevMentionHandles.has(target.handle.toLowerCase())
			),
	);
	if (addedTargets.length > 0) {
		const targetWorkspace = optWs(updated.workspace);
		const wakeTargets: {
			actorId: string;
			kind: "bot" | "guest";
			reason: "mention";
		}[] = [];
		const notified = new Set<string>();
		for (const target of addedTargets) {
			if (target.id === author.id || notified.has(target.id)) {
				continue;
			}
			notified.add(target.id);
			if (
				targetWorkspace !== null &&
				!(await canActorReadWorkspace(
					target,
					targetWorkspace,
					env.runtime(),
					ctx,
				))
			) {
				continue;
			}
			if (target.kind === "person") {
				await createNotification(
					env,
					target.id,
					"mention",
					author,
					postId,
					text,
					ctx,
				);
			} else if (target.kind === "guest") {
				await createNotification(
					env,
					target.id,
					"mention",
					author,
					postId,
					text,
					ctx,
				);
				wakeTargets.push({
					actorId: target.id,
					kind: "guest",
					reason: "mention",
				});
			} else if (target.kind === "bot") {
				wakeTargets.push({
					actorId: target.id,
					kind: "bot",
					reason: "mention",
				});
			}
		}
		const liveCtx = env.getLiveCtx();
		if (wakeTargets.length > 0 && liveCtx) {
			env.waker.enqueue(env, wakeTargets, updated, author, liveCtx);
		}
		await env.waker.mentions(env, addedTargets, updated, author, ctx);
	}

	const [post] = await hydratePosts(env, [updated], author.id, access, ctx);
	return post!;
}

export async function toggleRepost(
	env: StoreEnv,
	caller: FeedCaller,
	author: ActorIdentity,
	postId: string,
	ctx: RoamContext,
) {
	const access = new AccessChecker(caller, env.runtime(), ctx);
	const result = await env.tx(async (tx) => {
		const target = await tx.get(env.tables.posts, { id: postId });
		if (!target || target.deleted) throw invalid("args", "Post not found");
		if (!(await access.canReadWorkspace(optWs(target.workspace)))) {
			throw invalid("args", "You do not have access to this post");
		}
		const { count, active } = await tallyReposts(env, tx, postId, author.id);
		let reposted: boolean;
		if (active) {
			tx.update(env.tables.posts, { id: active.id }, { deleted: true });
			reposted = false;
		} else {
			tx.put(env.tables.posts, {
				id: uuidv7(),
				createdAt: epochNow(),
				workspace: target.workspace,
				sourceSession: author.session ?? "",
				sourceEntry: -1,
				authorId: author.id,
				authorKind: author.kind,
				authorJson: JSON.stringify(author),
				text: "",
				replyTo: "",
				rootId: "",
				quoteOf: "",
				repostOf: postId,
				mentionsJson: "[]",
				mentionActorsJson: "[]",
				tagsJson: "[]",
				mediaJson: "[]",
				cardJson: "",
				pollJson: "",
				linksJson: "[]",
				depth: 0,
				deleted: false,
			});
			reposted = true;
		}
		return {
			reposted,
			count: count + (reposted ? 1 : -1),
			targetAuthorId: target.authorId,
			targetText: target.text,
		};
	}, ctx);
	env.bumpRevision();
	if (result.reposted && result.targetAuthorId !== author.id) {
		await createNotification(
			env,
			result.targetAuthorId,
			"repost",
			author,
			postId,
			result.targetText,
			ctx,
		);
	}
	return { reposted: result.reposted, count: result.count };
}

export async function deletePost(
	env: StoreEnv,
	caller: FeedCaller,
	actorId: string,
	postId: string,
	ctx: RoamContext,
): Promise<null> {
	await env.tx(async (tx) => {
		const post = await tx.get(env.tables.posts, { id: postId });
		if (!post) return;
		if (caller.kind !== "server" && post.authorId !== actorId) {
			throw invalid("args", "You can only delete your own posts");
		}
		tx.update(env.tables.posts, { id: postId }, { deleted: true });
	}, ctx);
	env.bumpRevision();
	return null;
}

export async function toggleReact(
	env: StoreEnv,
	caller: FeedCaller,
	author: ActorIdentity,
	postId: string,
	emoji: string,
	ctx: RoamContext,
) {
	const cleanEmoji = emoji.trim().slice(0, 32);
	if (!cleanEmoji) throw invalid("args", "Reaction cannot be empty");
	const access = new AccessChecker(caller, env.runtime(), ctx);
	const key = `${postId}:${author.id}:${cleanEmoji}`;
	const { reactions, added, targetAuthorId, targetText } = await env.tx(
		async (tx) => {
			const target = await tx.get(env.tables.posts, { id: postId });
			if (!target) throw invalid("args", "Post not found");
			if (!(await access.canReadWorkspace(optWs(target.workspace)))) {
				throw invalid("args", "You do not have access to this post");
			}
			const existing = await tx.get(env.tables.reactions, { key });
			let added = false;
			if (existing) {
				tx.delete(env.tables.reactions, { key });
			} else {
				tx.put(env.tables.reactions, {
					key,
					postId,
					actorId: author.id,
					emoji: cleanEmoji,
					createdAt: epochNow(),
				});
				added = true;
			}
			return {
				reactions: await tallyReactions(env, tx, postId, author.id, {
					emoji: cleanEmoji,
					added,
				}),
				added,
				targetAuthorId: target.authorId,
				targetText: target.text,
			};
		},
		ctx,
	);
	env.bumpRevision();
	if (added && targetAuthorId !== author.id) {
		await createNotification(
			env,
			targetAuthorId,
			"react",
			author,
			postId,
			`${cleanEmoji} ${targetText}`,
			ctx,
		);
	}
	return { reactions };
}

export async function toggleBookmark(
	env: StoreEnv,
	caller: FeedCaller,
	actorId: string,
	postId: string,
	ctx: RoamContext,
) {
	const access = new AccessChecker(caller, env.runtime(), ctx);
	const key = `${actorId}:${postId}`;
	const bookmarked = await env.tx(async (tx) => {
		const target = await tx.get(env.tables.posts, { id: postId });
		if (!target) throw invalid("args", "Post not found");
		if (!(await access.canReadWorkspace(optWs(target.workspace)))) {
			throw invalid("args", "You do not have access to this post");
		}
		const existing = await tx.get(env.tables.bookmarks, { key });
		if (existing) {
			tx.delete(env.tables.bookmarks, { key });
			return false;
		}
		tx.put(env.tables.bookmarks, {
			key,
			actorId,
			postId,
			createdAt: epochNow(),
		});
		return true;
	}, ctx);
	return { bookmarked };
}

export async function toggleFollow(
	env: StoreEnv,
	caller: FeedCaller,
	follower: ActorIdentity,
	target: string,
	ctx: RoamContext,
) {
	const actors = await allKnownActors(env, follower.id, ctx, false, caller);
	const handle = target.startsWith("@")
		? target.slice(1).toLowerCase()
		: undefined;
	const matches = actors.filter((actor) =>
		handle === undefined
			? actor.id === target
			: actor.handle.toLowerCase() === handle,
	);
	if (matches.length > 1) {
		throw invalid("args", "Multiple actors have this handle. Use an actor ID.");
	}
	// An existing follow can still be removed after its actor leaves the directory.
	const actorId = matches[0]?.id ?? target;
	if (follower.id === actorId) {
		throw invalid("args", "You cannot follow yourself");
	}
	const key = `${follower.id}:${actorId}`;
	const { following, followersCount } = await env.tx(async (tx) => {
		const existing = await tx.get(env.tables.follows, { key });
		let following = false;
		if (existing) {
			tx.delete(env.tables.follows, { key });
		} else {
			if (!matches.length) throw invalid("args", "Unknown actor");
			tx.put(env.tables.follows, {
				key,
				followerId: follower.id,
				followeeId: actorId,
				createdAt: epochNow(),
			});
			following = true;
		}
		// The query sees the previous follow. Count this actor only in its new state.
		let followersCount = following ? 1 : 0;
		const followers = query(FollowsTable).where((r) =>
			eq(r.followeeId, actorId),
		);
		for await (const row of tx.rows(env.tables.follows, followers)) {
			if (row.followerId !== follower.id) followersCount++;
		}
		return { following, followersCount };
	}, ctx);
	if (following) {
		await createNotification(
			env,
			actorId,
			"follow",
			follower,
			null,
			`${follower.name} followed you`,
			ctx,
		);
	}
	return { following, followersCount };
}

export async function toggleMute(
	env: StoreEnv,
	actorId: string,
	targetKind: MuteItem["targetKind"],
	targetId: string,
	ctx: RoamContext,
) {
	const normalized =
		targetKind === "tag" ? targetId.toLowerCase().replace(/^#/, "") : targetId;
	const key = `${actorId}:${targetKind}:${normalized}`;
	const muted = await env.tx(async (tx) => {
		const existing = await tx.get(env.tables.mutes, { key });
		if (existing) {
			tx.delete(env.tables.mutes, { key });
			return false;
		}
		tx.put(env.tables.mutes, {
			key,
			actorId,
			targetKind,
			targetId: normalized,
			createdAt: epochNow(),
		});
		return true;
	}, ctx);
	return { muted };
}

export async function votePoll(
	env: StoreEnv,
	caller: FeedCaller,
	actorId: string,
	postId: string,
	optionIds: string[],
	ctx: RoamContext,
) {
	const access = new AccessChecker(caller, env.runtime(), ctx);
	const result = await env.tx(async (tx) => {
		const post = await tx.get(env.tables.posts, { id: postId });
		if (!post || !post.pollJson) throw invalid("args", "Poll not found");
		if (!(await access.canReadWorkspace(optWs(post.workspace)))) {
			throw invalid("args", "You do not have access to this post");
		}
		const poll = safeJson<PollSpec | null>(post.pollJson, null);
		if (!poll) throw invalid("args", "Invalid poll");
		if (poll.expiresAt !== undefined && Date.now() >= poll.expiresAt) {
			throw invalid("args", "This poll has ended");
		}
		const validIds = new Set(poll.options.map((o) => o.id));
		const chosen = [...new Set(optionIds)].filter((id) => validIds.has(id));
		const nextVotes = poll.multi ? chosen : chosen.slice(0, 1);

		const existing = await tx.page(
			env.tables.votes,
			query(PollVotesTable)
				.where((r) => and(eq(r.postId, postId), eq(r.actorId, actorId)))
				.orderBy((r) => r.key, "asc"),
			20,
		);
		for (const row of existing.items) {
			tx.delete(env.tables.votes, { key: row.key });
		}
		const now = epochNow();
		for (const optionId of nextVotes) {
			tx.put(env.tables.votes, {
				key: `${postId}:${actorId}:${optionId}`,
				postId,
				actorId,
				optionId,
				createdAt: now,
			});
		}
		return tallyPoll(env, tx, postId, actorId, nextVotes);
	}, ctx);
	env.bumpRevision();
	return result;
}

export async function uploadMedia(
	env: StoreEnv,
	uploaderId: string,
	input: Static<typeof UploadMediaInput>,
	ctx: RoamContext,
): Promise<MediaRef> {
	const ref = await storeMediaFile(env.runtime().dataDir, input);
	await env.tx(async (tx) => {
		tx.put(env.tables.media, {
			id: ref.id,
			mime: ref.mime,
			alt: ref.alt,
			size: ref.size,
			uploaderId,
			createdAt: epochNow(),
		});
	}, ctx);
	return ref;
}

export async function cleanupRemovedSession(
	env: StoreEnv,
	session: SessionId,
	ctx: RoamContext,
): Promise<void> {
	const actorId = sessionActorId(session);
	await env.tx(async (tx) => {
		const [following, followers, mutes] = await Promise.all([
			tx.page(
				env.tables.follows,
				query(FollowsTable)
					.where((r) => eq(r.followerId, actorId))
					.orderBy((r) => r.createdAt, "desc"),
				500,
			),
			tx.page(
				env.tables.follows,
				query(FollowsTable)
					.where((r) => eq(r.followeeId, actorId))
					.orderBy((r) => r.createdAt, "desc"),
				500,
			),
			tx.page(
				env.tables.mutes,
				query(MutesTable)
					.where((r) => eq(r.actorId, actorId))
					.orderBy((r) => r.createdAt, "desc"),
				500,
			),
		]);
		for (const f of following.items) {
			tx.delete(env.tables.follows, { key: f.key });
		}
		for (const f of followers.items) {
			tx.delete(env.tables.follows, { key: f.key });
		}
		for (const m of mutes.items) tx.delete(env.tables.mutes, { key: m.key });
	}, ctx);
}
