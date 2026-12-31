// Actor directory, profiles, mutes, trending tags, and notification helpers.
import {
	AllPeople,
	and,
	epochNow,
	epochOf,
	eq,
	invalid,
	lte,
	type PersonId,
	type PiPersonRow,
	query,
	type SessionId,
	type Tx,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import type { Actor, NotificationKind, TrendingTag } from "../contract.ts";
import type { RoamContext } from "../plugin.ts";
import {
	AccessChecker,
	canPersonReadSession,
	canPersonWriteSession,
	describeWorkspaceName,
	type FeedCaller,
	workspaceOfSession,
} from "./access.ts";
import { excerpt, toHandle } from "./parse.ts";
import { directory, sessionActor } from "./sessions.ts";
import {
	FollowsTable,
	MutesTable,
	NotificationsTable,
	PersonProfilesTable,
	PostsTable,
} from "./tables.ts";
import {
	type ActorIdentity,
	optWs,
	personActorId,
	safeJson,
	SCAN_CAP,
	type StoreEnv,
} from "./types.ts";

const READ_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

// Inbox refreshes and notification lists drain a recipient's backlog in small batches.
export async function maintainNotifications(
	env: StoreEnv,
	tx: Tx,
	personId: string,
) {
	const now = epochNow();
	const cutoff = now - READ_RETENTION_MS;
	const { items } = await tx.page(
		env.tables.notifs,
		query(NotificationsTable)
			.where((r) =>
				and(
					eq(r.recipientId, personId),
					eq(r.read, true),
					lte(r.readAt, cutoff),
				),
			)
			.orderBy((r) => r.readAt, "asc")
			.orderBy((r) => r.id, "asc"),
		50,
	);
	for (const { id, readAt } of items) {
		// Legacy read rows lack a timestamp. Give them a full week from first maintenance.
		if (readAt === 0) tx.update(env.tables.notifs, { id }, { readAt: now });
		else tx.delete(env.tables.notifs, { id });
	}
	return cutoff;
}

export async function countUnread(
	env: StoreEnv,
	personId: string,
	ctx: RoamContext,
): Promise<number> {
	return env.tx(async (tx) => {
		await maintainNotifications(env, tx, personId);
		const { items } = await tx.page(
			env.tables.notifs,
			query(NotificationsTable)
				.where((row) => and(eq(row.recipientId, personId), eq(row.read, false)))
				.orderBy((row) => row.createdAt, "desc"),
			500,
		);
		return items.length;
	}, ctx);
}

export async function upsertPerson(
	env: StoreEnv,
	person: PersonId,
	name: string,
	ctx: RoamContext,
): Promise<Actor> {
	const now = epochNow();
	const row = await env.tx(async (tx) => {
		const existing = await tx.get(env.tables.profiles, { personId: person });
		if (existing) {
			if (existing.name !== name && name && name !== "Guest") {
				const updated = { ...existing, name, updatedAt: now };
				tx.put(env.tables.profiles, updated);
				return updated;
			}
			return existing;
		}
		const base = toHandle(name, "person");
		let handle = base;
		const clash = await tx.page(
			env.tables.profiles,
			query(PersonProfilesTable)
				.where((r) => eq(r.handle, base))
				.orderBy((r) => r.handle, "asc"),
			1,
		);
		if (clash.items.length > 0) {
			handle = `${base}-${person.slice(-4).toLowerCase()}`;
		}
		const created = {
			personId: person,
			handle,
			name: name || handle,
			bio: "",
			updatedAt: now,
		};
		tx.put(env.tables.profiles, created);
		return created;
	}, ctx);
	return {
		id: personActorId(person),
		kind: "person",
		handle: row.handle,
		name: row.name,
		about: row.bio,
		face: "",
		person,
	};
}

export async function updateProfile(
	env: StoreEnv,
	person: PersonId,
	name: string,
	args: { handle?: string; bio?: string },
	ctx: RoamContext,
): Promise<Actor> {
	const now = epochNow();
	const row = await env.tx(async (tx) => {
		const existing = await tx.get(env.tables.profiles, { personId: person });
		const nextHandle = args.handle
			? toHandle(args.handle, "person")
			: (existing?.handle ?? toHandle(name, "person"));
		if (args.handle && nextHandle !== existing?.handle) {
			const clash = await tx.page(
				env.tables.profiles,
				query(PersonProfilesTable)
					.where((r) => eq(r.handle, nextHandle))
					.orderBy((r) => r.handle, "asc"),
				2,
			);
			if (clash.items.some((r) => r.personId !== person)) {
				throw invalid("args", `Handle @${nextHandle} is already taken`);
			}
		}
		const next = {
			personId: person,
			handle: nextHandle,
			name: existing?.name || name || nextHandle,
			bio:
				args.bio !== undefined ? args.bio.slice(0, 280) : (existing?.bio ?? ""),
			updatedAt: now,
		};
		tx.put(env.tables.profiles, next);
		return next;
	}, ctx);
	env.bumpRevision();
	return {
		id: personActorId(person),
		kind: "person",
		handle: row.handle,
		name: row.name,
		about: row.bio,
		face: "",
		person,
	};
}

async function installationPeople(
	env: StoreEnv,
	ctx: RoamContext,
): Promise<readonly PiPersonRow[]> {
	try {
		return await env.runtime().host.root(async (root) => {
			const all = await root.get(AllPeople, {});
			const listed = await all.list.watch(root);
			try {
				return listed.value.rows;
			} finally {
				await listed.stop();
			}
		}, ctx);
	} catch {
		return [];
	}
}

export async function syncInstallationPeople(
	env: StoreEnv,
	externalPersonIds: ReadonlySet<PersonId>,
	ctx: RoamContext,
): Promise<void> {
	const rows = await installationPeople(env, ctx);

	const candidates = rows.filter(
		(row) =>
			!externalPersonIds.has(row.person) &&
			row.roster?.plugin !== "howaboua.guests",
	);
	if (candidates.length === 0) return;

	const existing = await env.tx(
		async (tx) =>
			(
				await tx.page(
					env.tables.profiles,
					query(PersonProfilesTable).orderBy((r) => r.handle, "asc"),
					500,
				)
			).items,
		ctx,
	);
	const byPerson = new Map(existing.map((p) => [p.personId, p]));
	for (const row of candidates) {
		const prev = byPerson.get(row.person);
		if (!prev || (row.name && row.name !== "Guest" && prev.name !== row.name)) {
			await upsertPerson(env, row.person, row.name, ctx);
		}
	}
}

async function followSummary(env: StoreEnv, viewerId: string, tx: Tx | null) {
	const followers = new Map<string, number>();
	const following = new Map<string, number>();
	const viewerFollows = new Set<string>();
	if (tx) {
		for await (const f of tx.rows(env.tables.follows, query(FollowsTable))) {
			followers.set(f.followeeId, (followers.get(f.followeeId) ?? 0) + 1);
			following.set(f.followerId, (following.get(f.followerId) ?? 0) + 1);
			if (f.followerId === viewerId) viewerFollows.add(f.followeeId);
		}
	}
	return { followers, following, viewerFollows };
}

export async function allKnownActors(
	env: StoreEnv,
	viewerId: string,
	ctx: RoamContext,
	force = false,
	caller: FeedCaller | null = null,
	purpose: "directory" | "navigation" = "directory",
): Promise<Actor[]> {
	const liveOnly = purpose === "navigation";
	const externals = await env.loadExternalActors(ctx, force || liveOnly);
	const externalPersonIds = new Set<PersonId>(
		externals.flatMap((ext) => (ext.person ? [ext.person] : [])),
	);
	if (force) {
		await syncInstallationPeople(env, externalPersonIds, ctx);
	}
	const [profiles, { followers, following, viewerFollows }, postRows] =
		await Promise.all([
			env.tx(
				async (tx) =>
					(
						await tx.page(
							env.tables.profiles,
							query(PersonProfilesTable).orderBy((r) => r.handle, "asc"),
							500,
						)
					).items,
				ctx,
			),
			liveOnly
				? followSummary(env, viewerId, null)
				: env.tx((tx) => followSummary(env, viewerId, tx), ctx),
			liveOnly
				? []
				: env.tx(
						async (tx) =>
							(
								await tx.page(
									env.tables.posts,
									query(PostsTable)
										.where((r) => eq(r.deleted, false))
										.orderBy((r) => r.createdAt, "desc"),
									SCAN_CAP,
								)
							).items,
						ctx,
					),
		]);

	const enforceAcl = caller !== null && caller.kind !== "server";
	const access = enforceAcl
		? new AccessChecker(caller, env.runtime(), ctx)
		: undefined;

	const postsCount = new Map<string, number>();
	const seenAuthors = new Map<string, Actor>();
	for (const p of postRows) {
		if (access && !(await access.canReadWorkspace(optWs(p.workspace)))) {
			continue;
		}
		postsCount.set(p.authorId, (postsCount.get(p.authorId) ?? 0) + 1);
		if (!seenAuthors.has(p.authorId)) {
			const parsed = safeJson<Actor | null>(p.authorJson, null);
			if (parsed && parsed.kind !== "session")
				seenAuthors.set(p.authorId, parsed);
		}
	}

	const byId = new Map<string, Actor>();
	const people = liveOnly
		? new Set((await installationPeople(env, ctx)).map((row) => row.person))
		: undefined;
	for (const p of profiles) {
		if (
			externalPersonIds.has(p.personId as PersonId) ||
			(people && !people.has(p.personId as PersonId))
		)
			continue;
		const id = personActorId(p.personId as PersonId);
		byId.set(id, {
			id,
			kind: "person",
			handle: p.handle,
			name: p.name,
			about: p.bio,
			face: "",
			person: p.personId as PersonId,
		});
	}
	for (const ext of externals) {
		const hasPrivateHome = Boolean(ext.session || ext.workspace);
		if (enforceAcl && access && hasPrivateHome) {
			const canReadHome =
				caller.kind === "person" && ext.session
					? await canPersonReadSession(
							caller.person,
							ext.session,
							env.runtime(),
							ctx,
						)
					: await access.canReadWorkspace(
							ext.workspace ??
								(ext.session ? workspaceOfSession(ext.session) : null),
						);
			if (!canReadHome) {
				if (
					liveOnly ||
					(ext.id !== viewerId && (postsCount.get(ext.id) ?? 0) === 0)
				) {
					continue;
				}
				byId.set(ext.id, {
					id: ext.id,
					kind: ext.kind,
					handle: toHandle(ext.handle || ext.name, ext.kind),
					name: ext.name,
					about: ext.about,
					face: ext.face,
					...(ext.person ? { person: ext.person } : {}),
				});
				continue;
			}
			const canSeeJob =
				caller.kind === "person" && ext.session
					? await canPersonWriteSession(
							caller.person,
							ext.session,
							env.runtime(),
							ctx,
						)
					: caller.kind === "session" && ext.session
						? caller.session === ext.session
						: false;
			byId.set(ext.id, {
				id: ext.id,
				kind: ext.kind,
				handle: toHandle(ext.handle || ext.name, ext.kind),
				name: ext.name,
				about: ext.about,
				face: ext.face,
				...(ext.session ? { session: ext.session } : {}),
				...(ext.person ? { person: ext.person } : {}),
				...(ext.workspace ? { workspace: ext.workspace } : {}),
				...(ext.busy !== undefined ? { busy: ext.busy } : {}),
				...(canSeeJob && ext.activeJob ? { activeJob: ext.activeJob } : {}),
				...(ext.connected !== undefined ? { connected: ext.connected } : {}),
			});
			continue;
		}
		byId.set(ext.id, {
			id: ext.id,
			kind: ext.kind,
			handle: toHandle(ext.handle || ext.name, ext.kind),
			name: ext.name,
			about: ext.about,
			face: ext.face,
			...(ext.session ? { session: ext.session } : {}),
			...(ext.person ? { person: ext.person } : {}),
			...(ext.workspace ? { workspace: ext.workspace } : {}),
			...(ext.busy !== undefined ? { busy: ext.busy } : {}),
			...(ext.activeJob ? { activeJob: ext.activeJob } : {}),
			...(ext.connected !== undefined ? { connected: ext.connected } : {}),
		});
	}
	if (caller && caller.kind !== "server") {
		const registered = new Set(externals.map((a) => a.session));
		// Missing messaging authority must not hide people or bots, or revive old session snapshots.
		const sessions = await directory(caller, ctx).catch(
			() => new Map<SessionId, string>(),
		);
		// The broker omits the caller. Keep its profile and handle collisions
		// visible without relying on a prior post.
		if (caller.kind === "session" && !registered.has(caller.session)) {
			const own = await describeWorkspaceName(
				workspaceOfSession(caller.session),
				env.runtime(),
				ctx,
			);
			if (own !== undefined) sessions.set(caller.session, own);
		}
		for (const [session, name] of sessions) {
			if (registered.has(session)) continue;
			if (
				caller.kind === "person" &&
				!(await canPersonReadSession(
					caller.person,
					session,
					env.runtime(),
					ctx,
				))
			)
				continue;
			const actor = sessionActor(session, name);
			byId.set(actor.id, actor);
		}
	}
	for (const [id, author] of seenAuthors) {
		if (!byId.has(id)) byId.set(id, author);
	}

	return [...byId.values()].map((actor) => ({
		...actor,
		followersCount: followers.get(actor.id) ?? 0,
		followingCount: following.get(actor.id) ?? 0,
		postsCount: postsCount.get(actor.id) ?? 0,
		following: viewerFollows.has(actor.id),
	}));
}

export function actorMutes(env: StoreEnv, tx: Tx, actorId: string) {
	return tx.rows(
		env.tables.mutes,
		query(MutesTable)
			.where((r) => eq(r.actorId, actorId))
			.orderBy((r) => r.createdAt, "desc")
			.orderBy((r) => r.key, "desc"),
	);
}

export async function resolveMutes(
	env: StoreEnv,
	tx: Tx,
	actorId: string,
): Promise<{
	actors: Set<string>;
	tags: Set<string>;
	workspaces: Set<string>;
}> {
	const actors = new Set<string>();
	const tags = new Set<string>();
	const workspaces = new Set<string>();
	for await (const m of actorMutes(env, tx, actorId)) {
		if (m.targetKind === "actor") actors.add(m.targetId);
		else if (m.targetKind === "tag") tags.add(m.targetId.toLowerCase());
		else if (m.targetKind === "workspace") workspaces.add(m.targetId);
	}
	return { actors, tags, workspaces };
}

export async function createNotification(
	env: StoreEnv,
	recipientId: string,
	kind: NotificationKind,
	actor: ActorIdentity,
	postId: string | null,
	postExcerpt: string,
	ctx: RoamContext,
) {
	if (!recipientId.startsWith("person:") && !recipientId.startsWith("guest:")) {
		return;
	}
	if (recipientId === actor.id) return;
	await env.tx(async (tx) => {
		tx.put(env.tables.notifs, {
			id: uuidv7(),
			recipientId,
			kind,
			actorJson: JSON.stringify({
				id: actor.id,
				kind: actor.kind,
				handle: actor.handle,
				name: actor.name,
				about: actor.about,
				face: actor.face,
				...(actor.person ? { person: actor.person } : {}),
				...(actor.session ? { session: actor.session } : {}),
				...(actor.workspace ? { workspace: actor.workspace } : {}),
			}),
			postId: postId ?? "",
			postExcerpt: excerpt(postExcerpt, 140),
			read: false,
			readAt: 0,
			createdAt: epochNow(),
		});
	}, ctx);
	await env.emitUnread(recipientId, ctx);
}

export async function computeTrending(
	env: StoreEnv,
	caller: FeedCaller,
	ctx: RoamContext,
): Promise<TrendingTag[]> {
	const cutoff = epochOf(Date.now() - 7 * 24 * 3_600_000);
	const rows = await env.tx(
		async (tx) =>
			(
				await tx.page(
					env.tables.posts,
					query(PostsTable)
						.where((r) => eq(r.deleted, false))
						.orderBy((r) => r.createdAt, "desc"),
					300,
				)
			).items,
		ctx,
	);
	const access = new AccessChecker(caller, env.runtime(), ctx);
	const counts = new Map<string, number>();
	for (const r of rows) {
		if (r.createdAt < cutoff) continue;
		if (!(await access.canReadWorkspace(optWs(r.workspace)))) continue;
		for (const tag of safeJson<string[]>(r.tagsJson, [])) {
			counts.set(tag, (counts.get(tag) ?? 0) + 1);
		}
	}
	return [...counts.entries()]
		.sort((a, b) => b[1] - a[1])
		.slice(0, 10)
		.map(([tag, count]) => ({ tag, count }));
}
