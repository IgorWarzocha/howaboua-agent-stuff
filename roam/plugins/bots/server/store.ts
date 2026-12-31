import {
	arr,
	bool,
	int,
	invalid,
	method,
	nul,
	obj,
	oneOf,
	opt,
	reportError,
	SessionId,
	str,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import {
	DirectMessageReceipt,
	FeedWakeData,
	Idea,
	Job,
	JobChange,
	Line,
	May,
	Rules,
	Tag,
} from "../contract.ts";
import { botsPlugin, type RoamContext, type RoamFacetHost } from "../plugin.ts";
import { NO_IDEAS, NO_JOB, ONE_IDEA } from "../tool-copy.ts";
import { deliver, isWorking, stop } from "./deliver.ts";
import * as jobs from "./jobs.ts";
import {
	answered,
	forgetBot,
	forgetSession,
	heard,
	isTaken,
	leave,
	nobody,
	queueDirectMessage,
	queueFeedWake,
	State,
	untag,
	upgrade,
	wakeBot,
} from "./state.ts";

const RETRY_MS = 20_000;
const SETTLE_MS = 1_000;
const LOOK_AFTER_MS = 5 * 60_000;
/** `setTimeout` takes at most a signed 32-bit number of milliseconds. */
const LONGEST_TIMER = 2 ** 31 - 1;
const ALL = "all";

const Stored = botsPlugin.document("chats", {
	version: 10,
	migrate: upgrade,
	keyed: true,
	persist: true,
	schema: State,
	initial: nobody,
	checkpointWhen: (_state, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
});

const Shared = botsPlugin.document("shared-rules", {
	version: 1,
	keyed: true,
	persist: true,
	schema: obj({ rules: Rules }),
	initial: () => ({ rules: "" }),
	checkpointWhen: (_state, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
});

const Pair = obj({ bot: SessionId, chat: SessionId });
export const BotStore = botsPlugin.local("store", {
	version: 7,
	params: {},
	members: {
		known: State,
		sharedRules: Rules,
		setSharedRules: method(obj({ rules: Rules }), nul()),
		/** Also renames. */
		setBot: method(
			obj({
				session: SessionId,
				name: str(),
				thing: str(),
				about: str(),
				face: str(),
				may: May,
			}),
			nul(),
		),
		forgetBot: method(obj({ thing: str() }), nul()),
		forgetSession: method(obj({ session: SessionId }), nul()),
		heard: method(
			obj({
				chat: SessionId,
				lines: arr(Line),
				tags: arr(Tag),
				settled: bool(),
			}),
			nul(),
		),
		answered: method(
			obj({
				bot: SessionId,
				request: str(),
				text: str(),
				failed: bool(),
				calls: bool(),
			}),
			nul(),
		),
		untag: method(Pair, nul()),
		/** The bot goes by itself, in the middle of its own turn. */
		leave: method(Pair, nul()),
		takeJob: method(obj({ bot: SessionId, title: str(), note: str() }), Job),
		giveJob: method(obj({ bot: SessionId, title: str(), note: str() }), nul()),
		/** Answers the job as it was before. */
		changeJob: method(obj({ bot: SessionId, change: JobChange }), Job),
		turnEnded: method(
			obj({
				bot: SessionId,
				run: int(),
				how: oneOf("answered", "stopped", "failed"),
				moved: bool(),
				error: str(),
			}),
			nul(),
		),
		askedJob: method(obj({ question: str(), request: str() }), nul()),
		answerJob: method(obj({ question: str(), text: str() }), nul()),
		cancelJob: method(obj({ id: str() }), nul()),
		suggest: method(Idea, nul()),
		/** Its chat is there. */
		homeOf: method(obj({ id: str(), home: SessionId }), nul()),
		/** Somebody decided. */
		forgetIdea: method(obj({ id: str() }), nul()),
		/** The bot gets a turn of its own. */
		wake: method(obj({ bot: SessionId, digest: opt(str()) }), nul()),
		/** Queue an idempotent turn for Feed activity involving this bot. */
		feedWake: method(
			obj({ bot: SessionId, event: FeedWakeData }),
			oneOf("queued", "skipped"),
		),
		/** Queue a direct bot-to-bot message into the recipient's home chat. */
		queueDirectMessage: method(
			obj({
				from: SessionId,
				to: SessionId,
				message: str({ min: 1, max: 4_000 }),
				replyTo: opt(str({ max: 128 })),
			}),
			DirectMessageReceipt,
		),
		setFree: method(obj({ bots: arr(SessionId) }), nul()),
	},
});

export function serveStore(host: RoamFacetHost) {
	host.serve(BotStore, (_params, self) => {
		const shared = self.document(Shared);
		const documents = self.document(Stored);
		const state = documents.at(ALL);
		const runtime = self.registry(ServerRuntime);
		let live: RoamContext | undefined;
		let sending: Promise<void> | undefined;
		let retry: ReturnType<typeof setTimeout> | undefined;
		let alarm: ReturnType<typeof setTimeout> | undefined;
		let settle: ReturnType<typeof setTimeout> | undefined;

		/** Sends what is waiting, one after the other. What can't arrive now is tried again. */
		async function send(ctx: RoamContext) {
			const held = new Set<string>();
			for (;;) {
				const item = state.value.outgoing.find(({ id }) => !held.has(id));
				if (!item || ctx.abortSignal?.aborted) break;
				const target = item.toBot ? item.bot : item.chat;
				try {
					const name = state.value.bots.find(
						({ session }) => session === item.bot,
					)?.name;
					const how =
						name === undefined
							? "gone"
							: await deliver(item, name, target, runtime.value, ctx);
					if (how === "busy") {
						held.add(item.id);
						continue;
					}
					await documents.change(
						ALL,
						(draft) => {
							draft.outgoing = draft.outgoing.filter(
								({ id }) => id !== item.id,
							);
							// Archived or removed: nobody follows from or to there any more.
							if (how === "gone") untag(draft, item.bot, item.chat);
							if (how === "known")
								answered(draft, item.bot, {
									request: item.id,
									text: "",
									failed: false,
									calls: false,
								});
						},
						ctx,
					);
				} catch (error) {
					if (ctx.abortSignal?.aborted) return;
					reportError("bots: a message has not arrived yet", error, ctx);
					held.add(item.id);
				}
			}
			clearTimeout(retry);
			if (held.size) {
				retry = setTimeout(flush, RETRY_MS);
				retry.unref();
			}
		}
		function flush() {
			if (!live || !state.value.outgoing.length) return;
			const ctx = live;
			sending ??= send(ctx).finally(() => {
				sending = undefined;
				// Something came in after the last look.
				if (state.value.outgoing.length && !retry) flush();
				retry = undefined;
			});
		}
		/** Rings for the job that wakes up next. */
		function setAlarm() {
			clearTimeout(alarm);
			const at = jobs.nextWake(state.value);
			if (!live || !Number.isFinite(at)) return;
			const ctx = live;
			alarm = setTimeout(
				() =>
					void change((draft) => jobs.wakeUp(draft, Date.now()), ctx).catch(
						(error: unknown) => {
							if (!ctx.abortSignal?.aborted)
								reportError("bots: a job was not woken", error, ctx);
						},
					),
				Math.min(Math.max(at - Date.now(), 0), LONGEST_TIMER),
			);
		}
		/** Finds jobs nobody works on although they say so, such as after a crash. */
		async function lookAfter(ctx: RoamContext) {
			const open = state.value.jobs.filter(({ state }) => state === "working");
			for (const bot of new Set(open.map((job) => job.bot))) {
				try {
					if (await isWorking(bot, runtime.value, ctx)) continue;
					// It was looked at a moment ago, so its next turn may be on the way.
					const last = Math.max(
						...state.value.jobs.flatMap((job) =>
							job.bot === bot ? [job.at] : [],
						),
					);
					if (Date.now() - last < LOOK_AFTER_MS) continue;
					await change((draft) => jobs.pickUp(draft, bot, Date.now()), ctx);
				} catch (error) {
					if (ctx.abortSignal?.aborted) return;
					reportError("bots: could not look after a job", error, ctx);
				}
			}
		}
		self.onLive(async (ctx) => {
			live = ctx;
			flush();
			setAlarm();
			const watch = setInterval(() => void lookAfter(ctx), LOOK_AFTER_MS);
			watch.unref();
			void lookAfter(ctx);
			try {
				await untilAborted(ctx);
			} finally {
				live = undefined;
				clearTimeout(retry);
				clearTimeout(alarm);
				clearTimeout(settle);
				clearInterval(watch);
			}
		});

		const change = async (edit: (draft: State) => void, ctx: RoamContext) => {
			await documents.change(ALL, (draft) => edit(draft as State), ctx);
			flush();
			setAlarm();
			return null;
		};
		return {
			known: state,
			sharedRules: self.derive([shared.at(ALL)], ([value]) => value.rules),
			setSharedRules: async ({ rules }, ctx) => {
				await shared.change(
					ALL,
					(draft) => {
						draft.rules = rules;
					},
					ctx,
				);
				return null;
			},
			setBot: (bot, ctx) =>
				change((draft) => {
					if (isTaken(draft, bot.name, bot.session))
						throw invalid("args", `Somebody else is called ${bot.name}`);
					const old = draft.bots.find(({ session }) => session === bot.session);
					if (old) Object.assign(old, bot);
					else draft.bots.push(bot);
				}, ctx),
			forgetBot: ({ thing }, ctx) =>
				change((draft) => {
					const bot = draft.bots.find((item) => item.thing === thing);
					if (bot) forgetBot(draft, bot.session);
				}, ctx),
			forgetSession: ({ session }, ctx) =>
				change((draft) => forgetSession(draft, session), ctx),
			heard: ({ chat, ...news }, ctx) =>
				change((draft) => heard(draft, chat, news), ctx),
			answered: ({ bot, ...answer }, ctx) =>
				change((draft) => answered(draft, bot, answer), ctx),
			untag: async ({ bot, chat }, ctx) => {
				let busy = false;
				await change((draft) => {
					busy = untag(draft, bot, chat);
				}, ctx);
				if (busy) await stop(bot, runtime.value, ctx);
				return null;
			},
			leave: ({ bot, chat }, ctx) =>
				change((draft) => leave(draft, bot, chat), ctx),
			takeJob: async ({ bot, ...job }, ctx) => {
				let made: Job | undefined;
				await change((draft) => {
					made = { ...jobs.take(draft, bot, job, Date.now()) };
				}, ctx);
				return made!;
			},
			giveJob: ({ bot, ...job }, ctx) =>
				change((draft) => jobs.give(draft, bot, job, Date.now()), ctx),
			changeJob: async ({ bot, change: next }, ctx) => {
				let before: Job | undefined;
				await change((draft) => {
					before = jobs.change(draft, bot, next, Date.now());
					if (!before) throw invalid("args", NO_JOB);
				}, ctx);
				return before!;
			},
			turnEnded: async ({ bot, ...end }, ctx) => {
				await change(
					(draft) => jobs.turnEnded(draft, bot, end, Date.now()),
					ctx,
				);
				// What waited for the bot to be free. Its turn is only just ending.
				if (live) {
					clearTimeout(settle);
					settle = setTimeout(flush, SETTLE_MS);
					settle.unref();
				}
				return null;
			},
			askedJob: ({ question, request }, ctx) =>
				change((draft) => jobs.asked(draft, question, request), ctx),
			answerJob: ({ question, text }, ctx) =>
				change((draft) => jobs.answer(draft, question, text, Date.now()), ctx),
			cancelJob: ({ id }, ctx) =>
				change((draft) => jobs.cancel(draft, id), ctx),
			suggest: (idea, ctx) =>
				change((draft) => {
					const by = draft.bots.find(({ session }) => session === idea.bot);
					if (!by?.may.ideas) throw invalid("args", NO_IDEAS);
					if (draft.ideas.some(({ bot }) => bot === idea.bot))
						throw invalid("args", ONE_IDEA);
					if (isTaken(draft, idea.name))
						throw invalid("args", `Somebody is called ${idea.name} already`);
					draft.ideas.push(idea);
				}, ctx),
			homeOf: ({ id, home }, ctx) =>
				change((draft) => {
					const idea = draft.ideas.find((item) => item.id === id);
					if (idea) idea.home = home;
				}, ctx),
			forgetIdea: ({ id }, ctx) =>
				change((draft) => {
					draft.ideas = draft.ideas.filter((idea) => idea.id !== id);
				}, ctx),
			setFree: ({ bots }, ctx) =>
				change((draft) => jobs.setFree(draft, bots, Date.now()), ctx),
			wake: ({ bot, digest }, ctx) =>
				change((draft) => wakeBot(draft, bot, digest), ctx),
			feedWake: async ({ bot, event }, ctx) => {
				let result: "queued" | "skipped" = "skipped";
				await change((draft) => {
					result = queueFeedWake(draft, bot, event);
				}, ctx);
				return result;
			},
			queueDirectMessage: async (args, ctx) => {
				let receipt: DirectMessageReceipt | undefined;
				await change((draft) => {
					receipt = queueDirectMessage(draft, args, Date.now());
				}, ctx);
				return receipt!;
			},
		};
	});
}
