import {
	arr,
	bool,
	int,
	invalid,
	method,
	nul,
	obj,
	oneOf,
	reportError,
	SessionId,
	str,
	ThingId,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { ChatWorker, Line, Tag } from "../contract.ts";
import {
	guestsPlugin,
	type RoamContext,
	type RoamFacetHost,
} from "../plugin.ts";
import { isLive } from "./access.ts";
import {
	collected,
	collectFeed,
	forgetChat,
	forgetGuest,
	Guest,
	heard,
	isTaken,
	leave,
	nobody,
	type Outgoing,
	rung,
	say,
	State,
	upgrade,
	Waiting,
	waiting,
	wakeFeed,
} from "./state.ts";

const RETRY_MS = 20_000;
const KEEP_STARTS = 50;
const ALL = "all";

const Stored = guestsPlugin.document("guests", {
	version: 2,
	migrate: upgrade,
	keyed: true,
	persist: true,
	schema: State,
	initial: nobody,
	checkpointWhen: (_state, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
});

const Pair = obj({ guest: ThingId, chat: SessionId });
export const GuestStore = guestsPlugin.local("store", {
	version: 2,
	params: {},
	members: {
		known: State,
		setGuest: method(Guest, nul()),
		forgetGuest: method(obj({ guest: ThingId }), nul()),
		forgetChat: method(obj({ session: SessionId }), nul()),
		setPort: method(obj({ port: int() }), nul()),
		heard: method(
			obj({
				chat: SessionId,
				lines: arr(Line),
				tags: arr(Tag),
				settled: bool(),
			}),
			nul(),
		),
		rung: method(obj({ guest: ThingId, id: str(), reached: bool() }), nul()),
		/** Queues a lightweight Feed wake id without any post content. */
		feedWake: method(
			obj({
				guest: ThingId,
				authorKind: oneOf(
					"person",
					"bot",
					"guest",
					"session",
					"routine",
					"github",
				),
			}),
			oneOf("queued", "skipped"),
		),
		collectFeed: method(obj({ guest: ThingId, id: str() }), nul()),
		/** Everything the guest hasn't read, which from then on it has. */
		collect: method(obj({ guest: ThingId }), arr(Waiting)),
		say: method(
			obj({
				guest: ThingId,
				chat: SessionId,
				seen: int(),
				request: str(),
				text: str(),
				wake: bool(),
			}),
			nul(),
		),
		started: method(obj({ request: str(), chat: SessionId }), nul()),
		leave: method(Pair, nul()),
	},
});

export function serveStore(host: RoamFacetHost) {
	host.serve(GuestStore, (_params, self) => {
		const documents = self.document(Stored);
		const state = documents.at(ALL);
		const runtime = self.registry(ServerRuntime);
		let live: RoamContext | undefined;
		let sending: Promise<void> | undefined;
		let retry: ReturnType<typeof setTimeout> | undefined;

		const deliver = (
			{ id, guest, chat, text, wake, quiet }: Outgoing,
			ctx: RoamContext,
		) =>
			runtime.value.host.root(async (root) => {
				const name = state.value.guests.find(
					(item) => item.guest === guest,
				)?.name;
				if (!name || !(await isLive(chat, root))) return false;
				const there = await root.get(ChatWorker, { session: chat });
				return (await there.post(
					{ guest, name, text, request: id, wake, quiet },
					root,
				))
					? "arrived"
					: "busy";
			}, ctx);
		/** Sends what is waiting, one after the other. What can't arrive now is tried again. */
		async function send(ctx: RoamContext) {
			const held = new Set<string>();
			for (;;) {
				const item = state.value.outgoing.find(({ id }) => !held.has(id));
				if (!item || ctx.abortSignal?.aborted) break;
				try {
					const arrived = await deliver(item, ctx);
					if (arrived === "busy") {
						held.add(item.id);
						continue;
					}
					await documents.change(
						ALL,
						(draft) => {
							draft.outgoing = draft.outgoing.filter(
								({ id }) => id !== item.id,
							);
							if (!arrived) leave(draft as State, item.guest, item.chat);
						},
						ctx,
					);
				} catch (error) {
					if (ctx.abortSignal?.aborted) return;
					reportError("guests: a message has not arrived yet", error, ctx);
					held.add(item.id);
				}
			}
			clearTimeout(retry);
			retry = undefined;
			if (held.size) {
				retry = setTimeout(flush, RETRY_MS);
				retry.unref();
			}
		}
		function flush() {
			if (!live || !state.value.outgoing.length) return;
			sending ??= send(live).finally(() => {
				sending = undefined;
				// Something came in after the last look.
				if (!retry) flush();
			});
		}
		self.onLive(async (ctx) => {
			live = ctx;
			flush();
			try {
				await untilAborted(ctx);
			} finally {
				live = undefined;
				clearTimeout(retry);
				retry = undefined;
			}
		});

		const change = async (edit: (draft: State) => void, ctx: RoamContext) => {
			await documents.change(ALL, (draft) => edit(draft as State), ctx);
			flush();
			return null;
		};
		return {
			known: state,
			setGuest: (guest, ctx) =>
				change((draft) => {
					if (isTaken(draft, guest.name, guest.guest))
						throw invalid("args", `Somebody else is called ${guest.name}`);
					const old = draft.guests.find((item) => item.guest === guest.guest);
					if (old) Object.assign(old, guest);
					else draft.guests.push(guest);
				}, ctx),
			forgetGuest: ({ guest }, ctx) =>
				change((draft) => forgetGuest(draft, guest), ctx),
			forgetChat: ({ session }, ctx) =>
				change((draft) => forgetChat(draft, session), ctx),
			setPort: ({ port }, ctx) =>
				change((draft) => {
					draft.port = port;
				}, ctx),
			heard: ({ chat, ...news }, ctx) =>
				change((draft) => heard(draft, chat, news), ctx),
			rung: ({ guest, id, reached }, ctx) =>
				change((draft) => rung(draft, guest, id, reached), ctx),
			feedWake: async ({ guest, authorKind }, ctx) => {
				let result: "queued" | "skipped" = "skipped";
				await change((draft) => {
					result = wakeFeed(draft, guest, authorKind);
				}, ctx);
				return result;
			},
			collectFeed: ({ guest, id }, ctx) =>
				change((draft) => collectFeed(draft, guest, id), ctx),
			collect: async ({ guest }, ctx) => {
				let found: Waiting[] = [];
				await change((draft) => {
					// Copied and ticked off in one step, so nothing said meanwhile is lost.
					found = JSON.parse(JSON.stringify(waiting(draft, guest)));
					collected(
						draft,
						guest,
						draft.follows.flatMap((row) =>
							row.guest === guest ? [row.chat] : [],
						),
					);
				}, ctx);
				return found;
			},
			say: ({ guest, ...said }, ctx) =>
				change((draft) => say(draft, guest, said), ctx),
			started: (start, ctx) =>
				change((draft) => {
					draft.starts = [...draft.starts, start].slice(-KEEP_STARTS);
				}, ctx),
			leave: ({ guest, chat }, ctx) =>
				change((draft) => leave(draft, guest, chat), ctx),
		};
	});
}
