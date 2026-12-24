// Learns when people are around in the projects bots live in, and wakes each bot when that suits them.
import {
	arr,
	bool,
	int,
	method,
	nul,
	obj,
	reportError,
	SessionId,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { REST, TurnKind } from "../contract.ts";
import { botsPlugin, type RoamContext, type RoamFacetHost } from "../plugin.ts";
import { describe, isWorking } from "./deliver.ts";
import { noRhythm, record, Rhythm, SLOT_MS, Wake, wakesAt } from "./rhythm.ts";
import { BotStore } from "./store.ts";
import { Watched } from "./watched.ts";

const LOOK_MS = 60_000;
/** A look at its chat is noted again after this long. */
const SEEN_MS = 5 * 60_000;
const ALL = "all";

const State = obj({ projects: arr(Rhythm), wakes: arr(Wake) });
const Stored = botsPlugin.document("wakes", {
	version: 1,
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
		set: method(obj({ bot: SessionId, on: bool(), every: int() }), nul()),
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
	every: REST.every,
	woke: now,
	seen: now,
	said: 0,
	quiet: 0,
});

export function serveWakes(host: RoamFacetHost) {
	host.serve(Wakes, (_params, self) => {
		const documents = self.document(Stored);
		const state = documents.at(ALL);
		const store = self.get(BotStore, {});
		const watched = self.get(Watched, {});
		const runtime = self.registry(ServerRuntime);
		const projects = new Map<SessionId, string>();
		/** Projects somebody was around in during this quarter hour. */
		const around = new Set<string>();
		let slot = Math.floor(Date.now() / SLOT_MS);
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

		/** Every bot has a row, and every project with a bot a rhythm. The others are forgotten. */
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
							noRhythm(project),
					);
				},
				ctx,
			);
		}

		/** Somebody looking at a bot's chat has read what it said. */
		async function noteSeen(ctx: RoamContext, now: number) {
			const open = new Set(watched.chats.value);
			const old = ({ bot, said, seen }: Wake) =>
				open.has(bot) && (said > seen || now - seen > SEEN_MS);
			if (!state.value.wakes.some(old)) return;
			await documents.change(
				ALL,
				(draft) => {
					for (const wake of draft.wakes.filter(old)) wake.seen = now;
				},
				ctx,
			);
		}

		async function noteQuarter(ctx: RoamContext, now: number) {
			const next = Math.floor(now / SLOT_MS);
			if (next === slot) return;
			// After a longer gap nobody was counting, so only the last quarter hour it saw is noted.
			const at = slot * SLOT_MS;
			const were = new Set(around);
			slot = next;
			around.clear();
			projects.clear();
			await documents.change(
				ALL,
				(draft) => {
					for (const rhythm of draft.projects)
						record(rhythm, at, were.has(rhythm.project));
				},
				ctx,
			);
		}

		const idle = async (bot: SessionId, ctx: RoamContext) => {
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
			await keepUp(ctx, now);
			await noteQuarter(ctx, now);
			const here = new Set<string>();
			for (const session of watched.chats.value)
				here.add(await projectOf(session, ctx));
			for (const project of here) around.add(project);
			await noteSeen(ctx, now);
			for (const wake of state.value.wakes) {
				const { bot } = wake;
				const project = await projectOf(bot, ctx);
				const rhythm = state.value.projects.find(
					(item) => item.project === project,
				);
				if (!rhythm) continue;
				const at = wakesAt(wake, rhythm, here.has(project));
				if (at === undefined || at > now || !(await idle(bot, ctx))) continue;
				// First, so a crash costs one wake and never repeats it.
				await documents.change(
					ALL,
					(draft) => {
						const row = draft.wakes.find((item) => item.bot === bot);
						if (row) row.woke = now;
					},
					ctx,
				);
				await store.wake({ bot }, ctx);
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
			set: ({ bot, on, every }, ctx) =>
				change(bot, (wake) => Object.assign(wake, { on, every }), ctx),
			turnEnded: async ({ bot, kind, said }, ctx) => {
				const now = Date.now();
				await change(
					bot,
					(wake) => {
						const took = store.known.value.jobs.some(
							(job) => job.bot === bot && job.made >= wake.woke,
						);
						if (kind === "woke") wake.quiet = said || took ? 0 : wake.quiet + 1;
						if (kind === "person") wake.quiet = 0;
						if (said && kind !== "person" && kind !== "chat") wake.said = now;
					},
					ctx,
				);
				await noteSeen(ctx, now + 1);
				return null;
			},
		};
	});
}
