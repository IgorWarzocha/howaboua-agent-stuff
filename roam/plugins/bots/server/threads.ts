import {
	untilAborted,
	Workspace,
	reportError,
	type Static,
	allow,
	arr,
	constant,
	deny,
	method,
	nul,
	obj,
	type PersonId,
	SessionId,
} from "@earendil-works/pi-roam/v1";
import { SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { placeOf } from "../place.ts";
import { botsPlugin, type RoamFacetHost } from "../plugin.ts";
import { ThreadLaunch, ThreadsPage } from "../threads.ts";
import { keyOf, mayWrite } from "./access.ts";
import { BotStore } from "./store.ts";

const Launch = obj({ bot: SessionId, session: SessionId });
const Stored = botsPlugin.document("thread-launches", {
	version: 1,
	keyed: true,
	persist: true,
	schema: obj({ launches: arr(Launch) }),
	initial: () => ({ launches: [] }),
	checkpointWhen: (_state, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
});
export const Launches = botsPlugin.local("launches", {
	version: 2,
	params: {},
	members: {
		all: arr(Launch),
		assign: method(Launch, nul()),
		record: method(Launch, nul()),
		forget: method(obj({ session: SessionId }), nul()),
	},
});
export function serveThreads(host: RoamFacetHost) {
	host.serve(Launches, (_params, self) => {
		const docs = self.document(Stored);
		type Pair = Static<typeof Launch>;
		const assigned = self.writable<Pair[]>([]);
		const pending = new Map<
			string,
			{ pair: Pair; finish: () => void; refresh: () => void }
		>();
		const publish = () =>
			assigned.set([...pending.values()].map(({ pair }) => pair));
		let assign: ((pair: Pair) => Promise<void>) | undefined;
		// Follow the run even while nobody has the avatar open. A reused
		// session is not permanently owned by the bot that sent it work.
		self.onLive(async (ctx) => {
			assign = async (pair) => {
				const key = pair.bot + ":" + pair.session;
				const current = pending.get(key);
				if (current) return current.refresh();
				const ref = await ctx.get(Workspace, {
					workspace: placeOf(pair.session),
				});
				if (!ref.activity) {
					ref.release();
					return;
				}
				const watch = await ref.activity.watch(ctx).catch((error) => {
					ref.release();
					throw error;
				});
				if (pending.has(key) || ctx.abortSignal?.aborted) {
					await watch.stop().finally(() => ref.release());
					return;
				}
				let timer: ReturnType<typeof setTimeout> | undefined;
				const finish = () => {
					if (pending.get(key)?.pair !== pair) return;
					clearTimeout(timer);
					pending.delete(key);
					publish();
					void watch
						.stop()
						.finally(() => ref.release())
						.catch((error) => reportError("bots", error));
				};
				pending.set(key, { pair, finish, refresh: () => timer?.refresh() });
				publish();
				// Delivery can precede the first busy report.
				if (watch.value.attention !== "working")
					timer = setTimeout(finish, 10_000);
				watch.start(async (call) => {
					if (call.kind !== "value") return finish();
					if (call.value.attention === "working") {
						clearTimeout(timer);
						timer = undefined;
					} else if (!timer || call.value.attention === "failed") finish();
				});
			};
			try {
				await untilAborted(ctx);
			} finally {
				assign = undefined;
				for (const row of pending.values()) row.finish();
			}
		});
		return {
			all: self.derive([docs.at("all"), assigned], ([state, active]) => [
				...state.launches,
				...active,
			]),
			async assign(pair) {
				await assign?.(pair);
				return null;
			},
			async record(pair, ctx) {
				await docs.change(
					"all",
					(draft) => {
						if (!draft.launches.some((row) => row.session === pair.session))
							draft.launches.push(pair);
					},
					ctx,
				);
				return null;
			},
			async forget({ session }, ctx) {
				for (const { pair, finish } of pending.values())
					if (pair.bot === session || pair.session === session) finish();
				await docs.change(
					"all",
					(draft) => {
						draft.launches = draft.launches.filter(
							(row) => row.bot !== session && row.session !== session,
						);
					},
					ctx,
				);
				return null;
			},
		};
	});
	host.serve(
		ThreadLaunch,
		(_params, _principal, { bot }, self) => {
			const store = self.get(BotStore, {});
			const launches = self.get(Launches, {});
			const known = () =>
				store.known.value.bots.some((row) => row.session === bot);
			return {
				assign: async ({ session }, ctx) =>
					known() ? launches.assign({ bot, session }, ctx) : null,
				record: async ({ session }, ctx) =>
					known() ? launches.record({ bot, session }, ctx) : null,
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ bot: principal.session })
						: deny("Workers only"),
				),
		},
	);

	host.serve(
		ThreadsPage,
		({ bot }, principal, _admitted, self) => {
			const callerKey = keyOf((principal as { person: PersonId }).person);
			const launches = self.get(Launches, {});
			const store = self.get(BotStore, {});
			const mine = self.derive([launches.all, store.known], ([all, state]) =>
				state.bots.some((row) => row.session === bot)
					? [
							...new Set(
								all.filter((row) => row.bot === bot).map((row) => row.session),
							),
						]
					: [],
			);
			// SessionAccess goes null on archive, removal or loss of access. Never send hidden IDs to the page.
			const sessions = self.writable<SessionId[]>([]);
			self.onLive(async (ctx) => {
				const watched = new Map<SessionId, () => Promise<unknown>>();
				const visible = new Set<SessionId>();
				const publish = () => sessions.set([...visible]);
				const follow = async (session: SessionId) => {
					const access = await ctx.get(SessionAccess, { session, callerKey });
					const watch = await access.answer.watch(ctx).catch((error) => {
						access.release();
						throw error;
					});
					watched.set(session, () =>
						watch.stop().finally(() => access.release()),
					);
					if (watch.value?.ticks.includes("read")) visible.add(session);
					watch.start(async (call) => {
						if (!watched.has(session)) return;
						if (call.kind === "value" && call.value?.ticks.includes("read"))
							visible.add(session);
						else visible.delete(session);
						publish();
					});
				};
				const sync = async (ids: SessionId[]) => {
					const wanted = new Set(ids);
					for (const [session, stop] of watched)
						if (!wanted.has(session)) {
							watched.delete(session);
							visible.delete(session);
							await stop();
						}
					await Promise.all(ids.filter((id) => !watched.has(id)).map(follow));
					publish();
				};
				const watch = await mine.watch(ctx);
				try {
					await sync(watch.value);
					watch.start(async (call) =>
						sync(call.kind === "value" ? call.value : []),
					);
					await untilAborted(ctx);
				} finally {
					await watch.stop();
					await Promise.all([...watched.values()].map((stop) => stop()));
				}
			});
			return { sessions: self.derive([sessions], ([ids]) => ids) };
		},
		{
			admit: ({ bot }, principal, self) => {
				if (principal.kind !== "person") return constant(deny("People only"));
				const access = self.get(SessionAccess, {
					session: bot,
					callerKey: keyOf(principal.person as PersonId),
				});
				return self.derive([access.answer], ([now]) =>
					mayWrite(now) ? allow({}) : deny("Not in this chat"),
				);
			},
		},
	);
}
