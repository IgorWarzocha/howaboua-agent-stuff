import {
	type PersonId,
	type SessionId,
	type ThingId,
	allow,
	constant,
	contribute,
	defineFacet,
	deny,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import {
	admitOwner,
	PersonsRemoved,
	ServerRuntime,
	SessionAccess,
} from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import {
	type Faced,
	Following,
	GuestsSettings,
	Hub,
	Taggable,
} from "./contract.ts";
import { FeedActors, FeedBridge, type FeedBridgeService } from "./feed.ts";
import { guestsPlugin, type RoamContext } from "./plugin.ts";
import { keyOf, mayCall, personMay, reachable } from "./server/access.ts";
import { serveGuests } from "./server/guest.ts";
import { followMoves } from "./server/moves.ts";
import { Reachability, serveReachability } from "./server/reachability.ts";
import { seats, serveSeat } from "./server/seat.ts";
import { serveService, Service } from "./server/service.ts";
import { GuestStore, serveStore } from "./server/store.ts";

export default defineFacet((host, self) => {
	let feedBridge: FeedBridgeService | undefined;
	contribute(host, guestsPlugin.id("feed-bridge"), (part) => {
		const bridge = part.registry(FeedBridge);
		part.on(bridge, ({ value }) => {
			feedBridge = value;
		});
		part.onLive(async (ctx) => {
			feedBridge = bridge.value;
			try {
				await untilAborted(ctx);
			} finally {
				feedBridge = undefined;
			}
		});
	});
	serveStore(host);
	serveReachability(host);
	serveService(host, () => feedBridge);
	serveGuests(host);
	contribute(host, guestsPlugin.id("feed-actors"), (part) => {
		const runtime = part.registry(ServerRuntime);
		part.contribute(FeedActors, {
			kind: "guest",
			source: "guests",
			priority: 10,
			async list(ctx) {
				return runtime.value.host.root(async (root) => {
					const [store, reachability] = await Promise.all([
						root.get(GuestStore, {}),
						root.get(Reachability, {}),
					]);
					const { guests } = store.known.value;
					const listening = reachability.listening.value;
					return guests.map((guest) => ({
						id: `guest:${guest.guest}`,
						kind: "guest" as const,
						handle: guest.name,
						name: guest.name,
						about: guest.about,
						face: guest.face,
						person: guest.person,
						workspace: guest.place,
						connected: listening.includes(guest.guest),
						acceptsAuto: false,
						capabilities: ["guest"] as const,
					}));
				}, ctx);
			},
			async wake(actorId, event, ctx) {
				if (!actorId.startsWith("guest:")) return "unclaimed";
				const id = actorId.slice("guest:".length) as ThingId;
				return runtime.value.host.root(async (root) => {
					const store = await root.get(GuestStore, {});
					if (!store.known.value.guests.some((item) => item.guest === id))
						return "unclaimed" as const;
					return store.feedWake(
						{ guest: id, authorKind: event.authorKind },
						root,
					);
				}, ctx);
			},
		});
	});
	contribute(host, guestsPlugin.id("seat"), (part) => {
		// Held, so the service runs without anybody looking at it.
		part.get(Service, {});
		followMoves(part);
		const runtime = part.registry(ServerRuntime);
		serveSeat(
			part,
			seats(
				part.get(GuestStore, {}),
				part.get(Reachability, {}),
				() => runtime.value,
				() => feedBridge,
			),
		);
		// Somebody took its person away: its key must not bring it back.
		part.contribute(PersonsRemoved, (persons: readonly PersonId[], ctx) =>
			runtime.value.host.root(async (root) => {
				const store = await root.get(GuestStore, {});
				for (const guest of store.known.value.guests)
					if (guest.hash && persons.includes(guest.person))
						await store.setGuest({ ...guest, hash: "" }, root);
			}, ctx),
		);
	});
	self.contribute(SessionRemoved, async (session: SessionId, ctx) => {
		await (await ctx.get(GuestStore, {})).forgetChat({ session }, ctx);
	});

	host.serve(
		GuestsSettings,
		(_params, _principal, _admitted, object) => {
			const store = object.get(GuestStore, {});
			const service = object.get(Service, {});
			const reachability = object.get(Reachability, {});
			return {
				port: object.derive([store.known], ([{ port }]) => port),
				address: service.address,
				problem: service.problem,
				guests: object.derive(
					[store.known, reachability.listening],
					([{ guests }, listening]) =>
						guests.map(({ guest, name, place, reach }) => ({
							guest,
							name,
							place,
							through: reach.through,
							connected: listening.includes(guest),
						})),
				),
				setPort: async ({ port }, ctx) => {
					await store.setPort({ port }, ctx);
					await service.again({}, ctx);
					return null;
				},
				again: async (_args, ctx) => {
					await service.again({}, ctx);
					return null;
				},
			};
		},
		{ admit: admitOwner },
	);

	host.serve(
		Hub,
		(_params, _principal, { session }, object) => {
			const store = object.get(GuestStore, {});
			const service = object.get(Service, {});
			const reachability = object.get(Reachability, {});
			const runtime = object.registry(ServerRuntime);
			return {
				here: async (_args, ctx) => ({
					guests: await runtime.value.host.root(
						(root) => reachable(store.known.value, session, root),
						ctx,
					),
					follows: store.known.value.follows.flatMap(
						({ guest, chat, on, seen }) =>
							on && chat === session ? [{ guest, seen }] : [],
					),
				}),
				heard: async ({ lines, tags, settled }, ctx) => {
					const { guests } = store.known.value;
					const allowed = await runtime.value.host.root(
						(root) =>
							Promise.all(
								tags.map(async ({ guest, by }) => {
									const found = guests.find((item) => item.guest === guest);
									// The chat's worker only names guests its agent may tag.
									return (
										!!found && (by === null || (await mayCall(by, found, root)))
									);
								}),
							),
						ctx,
					);
					return store.heard(
						{
							chat: session,
							lines,
							tags: tags.filter((_, index) => allowed[index]),
							settled,
						},
						ctx,
					);
				},
				status: async (_args, ctx) => {
					const { guests, follows, port } = store.known.value;
					const listening = reachability.listening.value;
					const visible = await runtime.value.host.root(
						(root) =>
							Promise.all(
								guests.map(
									async ({ guest, person }) =>
										follows.some(
											(row) => row.guest === guest && row.chat === session,
										) ||
										(await personMay(person, "read", session, root).catch(
											() => false,
										)),
								),
							),
						ctx,
					);
					return {
						port,
						address: service.address.value,
						problem: service.problem.value,
						guests: guests.flatMap((guest, index) =>
							visible[index]
								? [
										{
											guest: guest.guest,
											name: guest.name,
											about: guest.about,
											through: guest.reach.through,
											keyed: !!guest.hash,
											connected: listening.includes(guest.guest),
											may: guest.may,
										},
									]
								: [],
						),
					};
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("A chat's own worker only"),
				),
		},
	);

	host.serve(
		Taggable,
		(_params, principal, _admitted, object) => {
			const shown = object.writable<Faced[]>([]);
			const store = object.get(GuestStore, {});
			const runtime = object.registry(ServerRuntime);
			let latest = 0;
			const look = async (ctx: RoamContext) => {
				if (principal?.kind !== "person") return;
				const { person } = principal;
				const own = ++latest;
				const { guests } = store.known.value;
				const may = await runtime.value.host.root(
					(root) =>
						Promise.all(guests.map((guest) => mayCall(person, guest, root))),
					ctx,
				);
				const next = guests.flatMap(({ guest, name, about, face }, index) =>
					may[index] ? [{ guest, name, about, face }] : [],
				);
				if (
					!ctx.abortSignal?.aborted &&
					own === latest &&
					JSON.stringify(next) !== JSON.stringify(shown.value)
				)
					shown.set(next);
			};
			object.onLive(async (ctx: RoamContext) => {
				let last = "";
				const changed = async () => {
					const key = JSON.stringify(
						store.known.value.guests.map(
							({ guest, place, name, about, face }) => [
								guest,
								place,
								name,
								about,
								face,
							],
						),
					);
					if (key === last) return;
					last = key;
					await look(ctx);
				};
				const watch = await store.known.watch(ctx);
				watch.start(async (call) => {
					if (call.kind === "value") await changed();
				});
				await changed();
				try {
					await untilAborted(ctx);
				} finally {
					await watch.stop();
				}
			});
			return {
				guests: object.derive([shown], ([guests]) => guests),
				look: async (_args, ctx) => {
					await look(ctx);
					return null;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({}) : deny("People only")),
		},
	);

	host.serve(
		Following,
		({ session }, _principal, _admitted, object) => {
			const store = object.get(GuestStore, {});
			const { listening } = object.get(Reachability, {});
			return {
				guests: object.derive(
					[store.known, listening],
					([{ guests, follows, calls }, there]) =>
						follows.flatMap(({ guest, chat, on, failed }) => {
							const found = guests.find((item) => item.guest === guest);
							if (!found || !on || chat !== session) return [];
							const call = calls.find(
								(item) => item.guest === guest && item.chat === chat,
							);
							const { name, face } = found;
							const unheard = !!call && !call.rung && !there.includes(guest);
							return [
								{
									guest,
									name,
									face,
									called: !!call && !unheard,
									failed: failed || unheard,
								},
							];
						}),
				),
				untag: ({ guest }, ctx) => store.leave({ guest, chat: session }, ctx),
			};
		},
		{
			admit: ({ session }, principal, admitting) => {
				if (principal.kind !== "person") return constant(deny("People only"));
				const { answer } = admitting.get(SessionAccess, {
					session,
					callerKey: keyOf(principal.person),
				});
				return admitting.derive([answer], ([now]) =>
					now?.ticks.includes("send") ? allow({}) : deny("Not in this chat"),
				);
			},
		},
	);
});
