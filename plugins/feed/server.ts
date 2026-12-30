import {
	allow,
	constant,
	contribute,
	defineFacet,
	deny,
	invalid,
	type SessionId,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import {
	ServerRuntime,
	serveSelections,
} from "@earendil-works/pi-roam/v1/server";
import { FeedSessions, sessionActor } from "./server/sessions.ts";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { FeedApi, FeedInbox, FeedWorkerApi } from "./contract.ts";
import { feedPlugin } from "./plugin.ts";
import { CardValidator, FeedActors, FeedBridge } from "./registries.ts";
import {
	describeWorkspaceName,
	requireParticipation,
	workspaceOfSession,
} from "./server/access.ts";
import { serveFeedKind } from "./server/kind.ts";
import { toHandle } from "./server/parse.ts";
import {
	type FeedService,
	FeedServiceHost,
	personActorId,
	serveFeedService,
} from "./server/store.ts";

export default defineFacet((host, self) => {
	serveSelections(host, [FeedSessions]);
	let service: FeedService | undefined;
	const readyWaiters = new Set<(svc: FeedService) => void>();

	const requireService = () => {
		if (!service) throw invalid("args", "Feed is still starting");
		return service;
	};

	const waitForService = async (
		ctx: Parameters<typeof untilAborted>[0],
	): Promise<FeedService | undefined> => {
		if (service) return service;
		let onReady: ((svc: FeedService) => void) | undefined;
		try {
			return await Promise.race([
				new Promise<FeedService>((resolve) => {
					onReady = resolve;
					readyWaiters.add(resolve);
				}),
				untilAborted(ctx).then(() => undefined),
			]);
		} finally {
			if (onReady) readyWaiters.delete(onReady);
		}
	};

	host.serve(FeedActors, {
		compose(table) {
			return table.flatMap(({ value }) => (value ? [value] : []));
		},
	});

	host.serve(CardValidator, {
		compose(table) {
			return table.find(({ value }) => value)?.value;
		},
	});

	host.serve(FeedBridge, {
		compose(table) {
			return table.find(({ value }) => value)?.value;
		},
	});

	serveFeedKind(host);
	serveFeedService(host, {
		onReady: (ready) => {
			service = ready;
			for (const waiter of readyWaiters) waiter(ready);
			readyWaiters.clear();
		},
	});

	// Hold FeedServiceHost at host lifetime so FeedBridge works even with zero open tabs/workers.
	contribute(host, feedPlugin.id("service"), (part) => {
		part.get(FeedServiceHost, {});
		part.contribute(FeedBridge, {
			publish: (input, ctx) => requireService().asBridge().publish(input, ctx),
			mentionableBots: (person, workspace, ctx) =>
				requireService().asBridge().mentionableBots!(person, workspace, ctx),
			asGuest: (input, ctx) => requireService().asBridge().asGuest(input, ctx),
			digest: (actorId, sinceMs, ctx) =>
				requireService().asBridge().digest(actorId, sinceMs, ctx),
		});
	});

	self.contribute(SessionRemoved, async (session: SessionId, ctx) => {
		if (!service) return;
		await service.onSessionRemoved(session, ctx);
	});

	host.serve(
		FeedApi,
		(_params, _principal, { person, name }, object) => {
			object.get(FeedServiceHost, {});
			const runtime = object.registry(ServerRuntime);
			const caller = { kind: "person" as const, person, name };
			const viewerId = personActorId(person);
			const revW = object.writable(service?.getRevision() ?? 0);
			const revision = object.derive([revW], ([v]) => v);
			object.onLive(async (ctx) => {
				const svc = await waitForService(ctx);
				if (!svc) return;
				revW.set(svc.getRevision());
				const unsub = svc.subscribeRevision((rev) => revW.set(rev));
				try {
					await untilAborted(ctx);
				} finally {
					unsub();
				}
			});

			const actor = async (ctx: Parameters<FeedService["upsertPerson"]>[2]) =>
				requireService().upsertPerson(person, name, ctx);

			return {
				revision,
				timeline: async (args, ctx) => {
					await actor(ctx);
					return requireService().timeline(caller, viewerId, args, ctx);
				},
				unavailablePosts: ({ ids }, ctx) =>
					requireService().unavailablePosts(caller, viewerId, ids, ctx),
				thread: async ({ postId }, ctx) =>
					requireService().thread(caller, viewerId, postId, ctx),
				search: async (args, ctx) =>
					requireService().search(caller, viewerId, args, ctx),
				notifications: async (args, ctx) =>
					requireService().notifications(viewerId, args, ctx),
				markNotificationsRead: (args, ctx) =>
					requireService().markNotificationsRead(viewerId, args, ctx),
				bookmarks: async (args, ctx) =>
					requireService().bookmarks(caller, viewerId, args, ctx),
				actors: async (args, ctx) => {
					await actor(ctx);
					return requireService().actors(caller, viewerId, args, ctx);
				},
				mentionGroups: async ({ workspace }, ctx) => {
					await actor(ctx);
					return requireService().mentionGroups(
						caller,
						viewerId,
						workspace ?? null,
						ctx,
					);
				},
				mentionTarget: (args, ctx) =>
					requireService().mentionTarget(caller, viewerId, args, ctx),
				profile: async ({ actorId }, ctx) =>
					requireService().profile(caller, viewerId, actorId, ctx),
				updateProfile: async (args, ctx) => {
					await requireParticipation(caller, null, runtime.value, ctx);
					return requireService().updateProfile(person, name, args, ctx);
				},
				compose: async (input, ctx) => {
					const me = await actor(ctx);
					return requireService().compose(caller, me, input, {}, ctx);
				},
				editPost: async ({ postId, text, mentionedActorIds }, ctx) => {
					const me = await actor(ctx);
					return requireService().editPost(
						caller,
						me,
						postId,
						text,
						mentionedActorIds,
						ctx,
					);
				},
				repost: async ({ postId }, ctx) => {
					const me = await actor(ctx);
					return requireService().repost(caller, me, postId, ctx);
				},
				deletePost: async ({ postId }, ctx) =>
					requireService().deletePost(caller, viewerId, postId, ctx),
				reactionNames: ({ postId, emoji }, ctx) =>
					requireService().reactionNames(caller, viewerId, postId, emoji, ctx),
				toggleReact: async ({ postId, emoji }, ctx) => {
					const me = await actor(ctx);
					return requireService().toggleReact(caller, me, postId, emoji, ctx);
				},
				toggleBookmark: async ({ postId }, ctx) =>
					requireService().toggleBookmark(caller, viewerId, postId, ctx),
				toggleFollow: async ({ actorId }, ctx) => {
					const me = await actor(ctx);
					return requireService().toggleFollow(caller, me, actorId, ctx);
				},
				toggleMute: async ({ targetKind, targetId }, ctx) =>
					requireService().toggleMute(viewerId, targetKind, targetId, ctx),
				mutes: async (_args, ctx) => requireService().mutes(viewerId, ctx),
				votePoll: async ({ postId, optionIds }, ctx) =>
					requireService().votePoll(caller, viewerId, postId, optionIds, ctx),
				uploadMedia: async ({ workspace, ...input }, ctx) => {
					await requireParticipation(
						caller,
						workspace ?? null,
						runtime.value,
						ctx,
					);
					return requireService().uploadMedia(viewerId, input, ctx);
				},
				getMedia: async ({ id }, ctx) =>
					requireService().getMedia(caller, viewerId, id, ctx),
				unfurl: async ({ url, workspace }, ctx) => {
					await requireParticipation(
						caller,
						workspace ?? null,
						runtime.value,
						ctx,
					);
					return requireService().unfurl(viewerId, url, ctx);
				},
				schedulePost: async (args, ctx) => {
					const me = await actor(ctx);
					return requireService().schedulePost(caller, me, args, ctx);
				},
				scheduledPosts: async (_args, ctx) =>
					requireService().scheduledPosts(viewerId, ctx),
				cancelScheduled: async ({ id }, ctx) =>
					requireService().cancelScheduled(viewerId, id, ctx),
				startSession: async (args, ctx) =>
					requireService().startSession(person, name, args, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "person"
						? allow({ person: principal.person, name: principal.name })
						: deny("Signed-in people only"),
				),
		},
	);

	host.serve(
		FeedInbox,
		({ person }, _principal, _admitted, object) => {
			object.get(FeedServiceHost, {});
			const personId = personActorId(person);
			const unreadW = object.writable(0);
			const unreadCount = object.derive([unreadW], ([v]) => v);
			object.onLive(async (ctx) => {
				const svc = await waitForService(ctx);
				if (!svc) return;
				unreadW.set(await svc.getUnread(personId, ctx));
				const unsub = svc.subscribeUnread(personId, (count) =>
					unreadW.set(count),
				);
				try {
					await untilAborted(ctx);
				} finally {
					unsub();
				}
			});
			return { unreadCount };
		},
		{
			admit: ({ person }, principal) =>
				constant(
					principal.kind === "person" && principal.person === person
						? allow({ person })
						: deny("Own inbox only"),
				),
		},
	);

	host.serve(
		FeedWorkerApi,
		({ conversation }, _principal, { session }, object) => {
			object.get(FeedServiceHost, {});
			const runtime = object.registry(ServerRuntime);
			const caller = {
				kind: "session" as const,
				session,
				topLevel: conversation === "main",
			};
			const ownWorkspace = workspaceOfSession(session);

			const resolveSessionActor = async (
				ctx: Parameters<FeedService["compose"]>[4],
			) => {
				const external = await requireService().sessionBot(session, ctx);
				if (external) {
					return {
						id: external.id,
						kind: external.kind,
						handle: toHandle(external.handle || external.name, external.kind),
						name: external.name,
						about: external.about,
						face: external.face,
						session,
						workspace: external.workspace ?? ownWorkspace,
					};
				}
				const wsName = await runtime.value.host
					.root(
						(root) => describeWorkspaceName(ownWorkspace, runtime.value, root),
						ctx,
					)
					.catch(() => undefined);
				return sessionActor(session, wsName ?? "");
			};

			return {
				read: async (args, ctx) => {
					const me = await resolveSessionActor(ctx);
					const tab = args.tab ?? "all";
					return requireService().timeline(
						caller,
						me.id,
						{
							...args,
							tab,
							...(tab === "project" && !args.workspace
								? { workspace: me.workspace ?? ownWorkspace }
								: {}),
						},
						ctx,
					);
				},
				thread: async ({ postId }, ctx) => {
					const me = await resolveSessionActor(ctx);
					return requireService().thread(caller, me.id, postId, ctx);
				},
				search: async (args, ctx) => {
					const me = await resolveSessionActor(ctx);
					return requireService().search(caller, me.id, args, ctx);
				},
				mentions: async (args, ctx) => {
					const me = await resolveSessionActor(ctx);
					return requireService().mentions(caller, me.id, args, ctx);
				},
				post: async (input, ctx) => {
					const me = await resolveSessionActor(ctx);
					return requireService().compose(
						caller,
						me,
						input,
						{ sourceSession: session },
						ctx,
					);
				},
				edit: async ({ postId, text, mentionedActorIds }, ctx) => {
					const me = await resolveSessionActor(ctx);
					return requireService().editPost(
						caller,
						me,
						postId,
						text,
						mentionedActorIds,
						ctx,
					);
				},
				deletePost: async ({ postId }, ctx) => {
					const me = await resolveSessionActor(ctx);
					return requireService().deletePost(caller, me.id, postId, ctx);
				},
				schedulePost: async (args, ctx) => {
					const me = await resolveSessionActor(ctx);
					return requireService().schedulePost(caller, me, args, ctx);
				},
				scheduledPosts: async (_args, ctx) => {
					const me = await resolveSessionActor(ctx);
					return requireService().scheduledPosts(me.id, ctx);
				},
				cancelScheduled: async ({ id }, ctx) => {
					const me = await resolveSessionActor(ctx);
					return requireService().cancelScheduled(me.id, id, ctx);
				},
				checkPost: async ({ postId }, ctx) => {
					const me = await resolveSessionActor(ctx);
					return requireService().canReadPost(caller, me.id, postId, ctx);
				},
				reply: async ({ postId, ...rest }, ctx) => {
					const me = await resolveSessionActor(ctx);
					return requireService().compose(
						caller,
						me,
						{ ...rest, replyTo: postId },
						{ sourceSession: session },
						ctx,
					);
				},
				quote: async ({ postId, ...rest }, ctx) => {
					const me = await resolveSessionActor(ctx);
					return requireService().compose(
						caller,
						me,
						{ ...rest, quoteOf: postId },
						{ sourceSession: session },
						ctx,
					);
				},
				repost: async ({ postId }, ctx) => {
					const me = await resolveSessionActor(ctx);
					return requireService().repost(caller, me, postId, ctx);
				},
				react: async ({ postId, emoji }, ctx) => {
					const me = await resolveSessionActor(ctx);
					return requireService().toggleReact(caller, me, postId, emoji, ctx);
				},
				follow: async ({ actorId }, ctx) => {
					const me = await resolveSessionActor(ctx);
					return requireService().toggleFollow(caller, me, actorId, ctx);
				},
				actors: async (args, ctx) => {
					const me = await resolveSessionActor(ctx);
					return requireService().actors(caller, me.id, args, ctx);
				},
				votePoll: async ({ postId, optionIds }, ctx) => {
					const me = await resolveSessionActor(ctx);
					return requireService().votePoll(
						caller,
						me.id,
						postId,
						optionIds,
						ctx,
					);
				},
				uploadMedia: async (input, ctx) => {
					const me = await resolveSessionActor(ctx);
					return requireService().uploadMedia(me.id, input, ctx);
				},
				getMedia: async ({ id, postId }, ctx) => {
					const me = await resolveSessionActor(ctx);
					return requireService().getMediaRecord(
						caller,
						me.id,
						id,
						postId,
						ctx,
					);
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("Session workers only"),
				),
		},
	);
});
