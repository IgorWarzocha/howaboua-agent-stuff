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
	type Tx,
	uuidv7,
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
} from "../contract.ts";
import { trimPostText } from "../mention-text.ts";
import type { RoamContext } from "../plugin.ts";
import {
	AccessChecker,
	canActorReadWorkspace,
	requireParticipation,
	type FeedCaller,
} from "./access.ts";
import { requirePublishAccess } from "./publishing-access.ts";
import { allKnownActors, createNotification } from "./actors.ts";
import { resolvePostMentions } from "./post-mentions.ts";
import {
	hydratePosts,
	tallyPoll,
	tallyReactions,
	tallyReposts,
} from "./hydrate.ts";
import { requireAttachmentAccess } from "./media-access.ts";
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

async function resolveOriginalPost(env: StoreEnv, tx: Tx, target: PostRow) {
	// Older reposts can point to another wrapper. Every repost inherits its target's scope.
	while (target.repostOf) {
		const original: PostRow | undefined = await tx.get(env.tables.posts, {
			id: target.repostOf,
		});
		if (
			!original ||
			original.deleted ||
			original.workspace !== target.workspace
		)
			throw invalid("args", "Original post not found");
		target = original;
	}
	return target;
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
	await requirePublishAccess(env, caller, input, ctx);
	const readAccess = new AccessChecker(caller, env.runtime(), ctx);
	if (input.workspace) {
		if (!(await access.canReadWorkspace(input.workspace))) {
			throw invalid("args", "You do not have access to this workspace");
		}
	}
	const text = trimPostText(input.text);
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
	const { mentionTargets, mentionLinksJson } = await resolvePostMentions(
		env,
		known,
		mentionHandles,
		input.mentionedActorIds,
		mentionWorkspace,
		ctx,
	);

	if (
		meta.requiredBotId &&
		(mentionHandles.length !== 1 ||
			mentionTargets.length !== 1 ||
			mentionTargets[0]?.kind !== "bot" ||
			mentionTargets[0].id !== meta.requiredBotId)
	) {
		throw invalid("args", "Selected bot is unavailable");
	}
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

	await requireAttachmentAccess(
		env,
		caller,
		author.id,
		{ media: input.media, links },
		ctx,
	);
	const { row, parentAuthorId, quotedAuthorId } = await env.tx(async (tx) => {
		let rootId = "";
		let depth = 0;
		let workspace = input.workspace ?? "";
		let parent: PostRow | undefined;
		let quote: PostRow | undefined;

		if (input.replyTo) {
			const requested = await tx.get(env.tables.posts, { id: input.replyTo });
			if (!requested) throw invalid("args", "Reply target not found");
			if (!(await access.canReadWorkspace(optWs(requested.workspace)))) {
				throw invalid("args", "You do not have access to this post");
			}
			parent = await resolveOriginalPost(env, tx, requested);
			rootId = parent.rootId || parent.id;
			depth = parent.depth + 1;
			if (!workspace) workspace = parent.workspace;
		}
		if (input.quoteOf) {
			const quoted = await tx.get(env.tables.posts, { id: input.quoteOf });
			if (!quoted || quoted.deleted)
				throw invalid("args", "Quoted post not found");
			if (!(await access.canReadWorkspace(optWs(quoted.workspace)))) {
				throw invalid("args", "You do not have access to this post");
			}
			quote = await resolveOriginalPost(env, tx, quoted);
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
			replyTo: parent?.id ?? "",
			rootId,
			quoteOf: quote?.id ?? "",
			repostOf: "",
			mentionsJson: JSON.stringify(mentionHandles),
			mentionActorsJson: JSON.stringify(mentionTargets.map((a) => a.id)),
			mentionLinksJson,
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
		return {
			row,
			parentAuthorId: parent?.authorId,
			quotedAuthorId: quote?.authorId,
		};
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
	await access.requireInteraction(optWs(existing.workspace));
	const text = trimPostText(rawText);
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
	const { mentionTargets, mentionLinksJson } = await resolvePostMentions(
		env,
		known,
		mentionHandles,
		mentionedActorIds,
		optWs(existing.workspace),
		ctx,
		existing,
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
			mentionLinksJson,
			tagsJson: JSON.stringify(tags),
			linksJson: JSON.stringify(links),
		};
		tx.update(env.tables.posts, { id: postId }, patch);
		tx.put(env.tables.edits, { postId, editedAt: now });
		return { ...(current as PostRow), ...patch };
	}, ctx);

	env.bumpRevision();

	// Notify/wake only actors newly targeted by this edit.
	const addedTargets = mentionTargets.filter((target) => {
		if (prevMentionActors.has(target.id)) return false;
		if (mentionedActorIds?.includes(target.id)) return true;
		if (target.kind === "session" && prevMentionHandles.has(target.handle))
			return false;
		return (
			prevMentionActors.size > 0 ||
			!prevMentionHandles.has(target.handle.toLowerCase())
		);
	});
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
		const post = await tx.get(env.tables.posts, { id: postId });
		if (!post || post.deleted) throw invalid("args", "Post not found");
		await access.requireInteraction(optWs(post.workspace));
		const target = await resolveOriginalPost(env, tx, post);
		const { count, active } = await tallyReposts(env, tx, target.id, author.id);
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
				repostOf: target.id,
				mentionsJson: "[]",
				mentionActorsJson: "[]",
				mentionLinksJson: "[]",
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
			targetId: target.id,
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
			result.targetId,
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
		await requireParticipation(
			caller,
			optWs(post.workspace),
			env.runtime(),
			ctx,
		);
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

	const { reactions, added, target } = await env.tx(async (tx) => {
		const post = await tx.get(env.tables.posts, { id: postId });
		if (!post || post.deleted) throw invalid("args", "Post not found");
		await access.requireInteraction(optWs(post.workspace));
		const target = await resolveOriginalPost(env, tx, post);
		const key = `${target.id}:${author.id}:${cleanEmoji}`;
		const existing = await tx.get(env.tables.reactions, { key });
		let added = false;
		if (existing) {
			tx.delete(env.tables.reactions, { key });
		} else {
			tx.put(env.tables.reactions, {
				key,
				postId: target.id,
				actorId: author.id,
				emoji: cleanEmoji,
				createdAt: epochNow(),
			});
			added = true;
		}
		return {
			reactions: await tallyReactions(env, tx, target.id, author.id, {
				emoji: cleanEmoji,
				added,
			}),
			added,
			target,
		};
	}, ctx);
	env.bumpRevision();
	if (added && target.authorId !== author.id) {
		await createNotification(
			env,
			target.authorId,
			"react",
			author,
			target.id,
			`${cleanEmoji} ${target.text}`,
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
	const bookmarked = await env.tx(async (tx) => {
		const target = await tx.get(env.tables.posts, { id: postId });
		if (!target) throw invalid("args", "Post not found");
		if (!(await access.canReadWorkspace(optWs(target.workspace)))) {
			throw invalid("args", "You do not have access to this post");
		}
		const original = await resolveOriginalPost(env, tx, target);
		const key = `${actorId}:${original.id}`;
		const existing = await tx.get(env.tables.bookmarks, { key });
		if (existing) {
			tx.delete(env.tables.bookmarks, { key });
			return false;
		}
		tx.put(env.tables.bookmarks, {
			key,
			actorId,
			postId: original.id,
			createdAt: epochNow(),
		});
		return true;
	}, ctx);
	env.bumpRevision();
	return { bookmarked };
}

export async function toggleFollow(
	env: StoreEnv,
	caller: FeedCaller,
	follower: ActorIdentity,
	target: string,
	ctx: RoamContext,
) {
	await requireParticipation(caller, null, env.runtime(), ctx);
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
	env.bumpRevision();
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
	env.bumpRevision();
	return { muted };
}

export async function votePoll(
	env: StoreEnv,
	caller: FeedCaller,
	actorId: string,
	requestedId: string,
	optionIds: string[],
	ctx: RoamContext,
) {
	const access = new AccessChecker(caller, env.runtime(), ctx);
	const result = await env.tx(async (tx) => {
		const requested = await tx.get(env.tables.posts, { id: requestedId });
		if (!requested || requested.deleted)
			throw invalid("args", "Poll not found");
		await access.requireInteraction(optWs(requested.workspace));
		const post = await resolveOriginalPost(env, tx, requested);
		if (!post.pollJson) throw invalid("args", "Poll not found");
		const postId = post.id;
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
