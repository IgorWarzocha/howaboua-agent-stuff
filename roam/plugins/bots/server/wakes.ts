// Learns when people use the projects bots live in, lets the bots work once everybody has left, and holds them back when
// somebody returns.
import {
	arr,
	bool,
	method,
	nul,
	nullable,
	obj,
	reportError,
	SessionId,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { ChatWorker, Hours, REST, TurnKind } from "../contract.ts";
import type { FeedBridgeService } from "../feed.ts";
import type { RoamVilleWakeBridgeService } from "../roamville.ts";
import { botsPlugin, type RoamContext, type RoamFacetHost } from "../plugin.ts";
import { feedDigestText } from "../tool-copy.ts";
import { describe, isWorking } from "./deliver.ts";
import {
	endWeek,
	HOUR_MS,
	hourAt,
	isFree,
	isWeekOver,
	isWorthIt,
	lookBack,
	note,
	noUse,
	startWith,
	Use,
	Wake,
} from "./rhythm.ts";
import { BotStore } from "./store.ts";
import { Watched } from "./watched.ts";

const LOOK_MS = 60_000;
const ALL = "all";

/** A folder is asked about when everybody has just left, and now and then while nobody comes. */
const FOLDER_AGAIN_MS = HOUR_MS;
const FOLDER_ALONE_MS = 7 * 24 * HOUR_MS;

const State = obj({ projects: arr(Use), wakes: arr(Wake) });
const Stored = botsPlugin.document("wakes", {
	version: 3,
	// The first two kept other counts. Every bot starts to learn again.
	migrate: () => ({ projects: [], wakes: [] }),
	keyed: true,
	persist: true,
	schema: State,
	initial: () => ({ projects: [], wakes: [] }),
	checkpointWhen: (_state, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
});

export const Wakes = botsPlugin.local("wakes", {
	version: 1,
	params: {},
	members: {
		set: method(obj({ bot: SessionId, on: bool() }), nul()),
		/** A person says when they use the bot's project, or that it should find out again. */
		startWith: method(obj({ bot: SessionId, hours: nullable(Hours) }), nul()),
		/** Whether somebody uses the bot's project right now. */
		around: method(obj({ bot: SessionId }), bool()),
		/** A turn of the bot ended. `said`: there is something new to read in its chat. */
		turnEnded: method(
			obj({ bot: SessionId, kind: TurnKind, said: bool() }),
			nul(),
		),
	},
});

const fresh = (bot: SessionId, now: number): Wake => ({
	bot,
	on: REST.wakes,
	woke: now,
	ended: now,
	unread: false,
	used: 0,
	idle: 0,
});

export function serveWakes(
	host: RoamFacetHost,
	feedBridge: () => FeedBridgeService | undefined = () => undefined,
	roamVilleBridge: () => RoamVilleWakeBridgeService | undefined = () =>
		undefined,
) {
	host.serve(Wakes, (_params, self) => {
		const documents = self.document(Stored);
		const state = documents.at(ALL);
		const store = self.get(BotStore, {});
		const watched = self.get(Watched, {});
		const runtime = self.registry(ServerRuntime);
		const projects = new Map<SessionId, string>();
		/** Projects somebody uses right now. */
		let used = new Set<string>();
		const asked = new Map<SessionId, number>();
		let looking: Promise<void> | undefined;

		async function projectOf(session: SessionId, ctx: RoamContext) {
			const known = projects.get(session);
			if (known !== undefined) return known;
			// One chat that can't be read doesn't keep the other bots from waking up.
			const parent = await runtime.value.host
				.root(async (root) => (await describe(session, root)).parent, ctx)
				.catch(() => null);
			projects.set(session, parent ?? "");
			return parent ?? "";
		}

		/** Every bot has a row, and every project with a bot too. The others are forgotten. */
		async function keepUp(ctx: RoamContext, now: number) {
			const bots = store.known.value.bots.map(({ session }) => session);
			const homes = new Set(
				await Promise.all(bots.map((bot) => projectOf(bot, ctx))),
			);
			const { wakes, projects: known } = state.value;
			if (
				wakes.length === bots.length &&
				known.length === homes.size &&
				bots.every((bot) => wakes.some((wake) => wake.bot === bot)) &&
				known.every(({ project }) => homes.has(project))
			)
				return;
			await documents.change(
				ALL,
				(draft) => {
					draft.wakes = bots.map(
						(bot) =>
							draft.wakes.find((wake) => wake.bot === bot) ?? fresh(bot, now),
					);
					draft.projects = [...homes].map(
						(project) =>
							draft.projects.find((item) => item.project === project) ??
							noUse(project, now),
					);
				},
				ctx,
			);
		}

		/** Somebody looking at a bot's chat has read what it said. */
		async function noteRead(ctx: RoamContext) {
			const read = ({ bot, unread }: Wake) =>
				unread && watched.chats.value.includes(bot);
			if (!state.value.wakes.some(read)) return;
			await documents.change(
				ALL,
				(draft) => {
					for (const wake of draft.wakes.filter(read)) wake.unread = false;
				},
				ctx,
			);
		}

		/** Counts the hours for every bot of the project. */
		function count(
			draft: { projects: Use[]; wakes: Wake[] },
			project: string,
			hours: readonly number[],
		) {
			const use = draft.projects.find((item) => item.project === project);
			const news = use ? note(use, hours) : 0;
			for (const wake of draft.wakes)
				if (projects.get(wake.bot) === project) wake.used += news;
		}

		/** Once an hour while a project is used, and once a week. */
		async function noteUse(ctx: RoamContext, now: number) {
			const hour = hourAt(now);
			const due = (use: Use) =>
				isWeekOver(use, now) || (used.has(use.project) && use.last < hour);
			if (!state.value.projects.some(due)) return;
			await documents.change(
				ALL,
				(draft) => {
					for (const use of draft.projects) {
						if (isWeekOver(use, now)) endWeek(use, now);
						if (used.has(use.project)) count(draft, use.project, [hour]);
					}
				},
				ctx,
			);
		}

		/** Work somebody did in the bot's folder without Roam. */
		async function askFolder(wake: Wake, project: string, ctx: RoamContext) {
			const { bot, woke, ended } = wake;
			asked.set(bot, Date.now());
			const { times, known } = await runtime.value.host.root(
				async (root) =>
					(await root.get(ChatWorker, { session: bot })).folder({}, root),
				ctx,
			);
			const hours = times
				// What changed while it worked by itself was the bot.
				.filter((at) => at < woke || at > ended)
				// Whatever was done then took a while.
				.flatMap((at) => [hourAt(at) - 1, hourAt(at)]);
			await documents.change(
				ALL,
				(draft) => {
					const use = draft.projects.find((item) => item.project === project);
					if (use) lookBack(use, hours, hourAt(known));
					count(draft, project, hours);
				},
				ctx,
			);
		}

		/** Whether the bot has the project to itself. */
		async function hasTime(wake: Wake, ctx: RoamContext) {
			const project = await projectOf(wake.bot, ctx);
			const { free, own } = store.known.value;
			const until = free.includes(wake.bot);
			const check = () => {
				const use = state.value.projects.find(
					(item) => item.project === project,
				);
				return !!use && !used.has(project) && isFree(use, until, Date.now());
			};
			if (!wake.on || !check()) return false;
			const since = Date.now() - (asked.get(wake.bot) ?? 0);
			const often = until ? FOLDER_ALONE_MS : FOLDER_AGAIN_MS;
			if (own.includes(wake.bot) || since < often) return true;
			// A folder that can't be read is as good as one that didn't change.
			await askFolder(wake, project, ctx).catch(() => {});
			return check();
		}

		const isIdle = async (bot: SessionId, ctx: RoamContext) => {
			const { work, outgoing, jobs } = store.known.value;
			return (
				!work.some((item) => item.bot === bot) &&
				!outgoing.some((item) => item.bot === bot) &&
				!jobs.some((job) => job.bot === bot && job.state === "working") &&
				!(await isWorking(bot, runtime.value, ctx))
			);
		};

		async function look(ctx: RoamContext) {
			const now = Date.now();
			projects.clear();
			await keepUp(ctx, now);
			used = new Set(
				await Promise.all(
					watched.chats.value.map((session) => projectOf(session, ctx)),
				),
			);
			await noteUse(ctx, now);
			await noteRead(ctx);
			const free: SessionId[] = [];
			for (const wake of state.value.wakes)
				if (await hasTime(wake, ctx)) free.push(wake.bot);
			if (free.join() !== store.known.value.free.join())
				await store.setFree({ bots: free }, ctx);
			for (const bot of free) {
				const wake = state.value.wakes.find((item) => item.bot === bot);
				if (!wake || !isWorthIt(wake) || !(await isIdle(bot, ctx))) continue;
				// First, so a crash costs one wake and never repeats it.
				await documents.change(
					ALL,
					(draft) => {
						const row = draft.wakes.find((item) => item.bot === bot);
						if (row) Object.assign(row, { woke: now, ended: now, used: 0 });
					},
					ctx,
				);
				let digest = "";
				const info = store.known.value.bots.find(
					(item) => item.session === bot,
				);
				if (info?.may.curious) {
					const parts: string[] = [];
					try {
						const bridge = feedBridge();
						if (bridge) {
							const found = await bridge.digest(
								`bot:${bot}`,
								wake.ended || wake.woke,
								ctx,
							);
							const text = feedDigestText(found);
							if (text) parts.push(text);
						}
					} catch {
						// Best-effort: Feed issues must never block autonomous wakes.
					}
					try {
						const rv = roamVilleBridge();
						if (rv) {
							const note = await rv.digestForBot(
								bot,
								wake.ended || wake.woke,
								ctx,
							);
							if (note) parts.push(note);
						}
					} catch {
						// Best-effort: RoamVille issues must never block autonomous wakes.
					}
					digest = parts.join("\n\n");
				}
				await store.wake(digest ? { bot, digest } : { bot }, ctx);
			}
		}

		self.onLive(async (ctx) => {
			let again = false;
			const run = () => {
				if (looking) {
					again = true;
					return;
				}
				looking = look(ctx)
					.catch((error: unknown) => {
						if (!ctx.abortSignal?.aborted)
							reportError(
								"bots: could not look who should wake up",
								error,
								ctx,
							);
					})
					.finally(() => {
						looking = undefined;
						if (again && !ctx.abortSignal?.aborted) {
							again = false;
							run();
						}
					});
			};
			const watch = await watched.chats.watch(ctx);
			watch.start(async () => run());
			const timer = setInterval(run, LOOK_MS);
			timer.unref();
			run();
			try {
				await untilAborted(ctx);
			} finally {
				clearInterval(timer);
				await watch.stop();
				await looking;
			}
		});

		const change = async (
			bot: SessionId,
			edit: (wake: Wake) => void,
			ctx: RoamContext,
		) => {
			await documents.change(
				ALL,
				(draft) => {
					let row = draft.wakes.find((item) => item.bot === bot);
					if (!row) {
						draft.wakes.push(fresh(bot, Date.now()));
						row = draft.wakes.at(-1)!;
					}
					edit(row);
				},
				ctx,
			);
			return null;
		};
		return {
			around: async ({ bot }, ctx) => used.has(await projectOf(bot, ctx)),
			startWith: async ({ bot, hours }, ctx) => {
				const project = await projectOf(bot, ctx);
				asked.delete(bot);
				await keepUp(ctx, Date.now());
				await documents.change(
					ALL,
					(draft) => {
						const use = draft.projects.find((item) => item.project === project);
						if (!use) return;
						if (hours) startWith(use, hours);
						else Object.assign(use, noUse(project, Date.now()));
					},
					ctx,
				);
				return null;
			},
			set: ({ bot, on }, ctx) =>
				change(bot, (wake) => Object.assign(wake, { on }), ctx),
			turnEnded: async ({ bot, kind, said }, ctx) => {
				if (kind === "person" || kind === "chat") return null;
				await change(
					bot,
					(wake) => {
						const took = store.known.value.jobs.some(
							(job) => job.bot === bot && job.made >= wake.woke,
						);
						if (kind === "woke")
							wake.idle =
								said || took ? Math.max(0, wake.idle - 1) : wake.idle + 1;
						if (kind !== "rest") wake.ended = Date.now();
						if (said) wake.unread = true;
					},
					ctx,
				);
				await noteRead(ctx);
				return null;
			},
		};
	});
}
