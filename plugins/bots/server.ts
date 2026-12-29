import {
	allow,
	constant,
	contribute,
	defineFacet,
	deny,
	invalid,
	type PersonId,
	PI_WORKSPACE,
	type Reference,
	type SessionId,
	type ThingId,
	ThingsList,
	untilAborted,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import {
	admitOwner,
	ServerRuntime,
	serveRequestTypes,
	SessionAccess,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import {
	BotRulesKind,
	BotsSettings,
	ChatWorker,
	type FacedBot,
	Following,
	Hub,
	JobsPage,
	NewBot,
	Question,
	Taggable,
} from "./contract.ts";
import { FeedActors, FeedBridge, type FeedBridgeService } from "./feed.ts";
import {
	RoamVilleWakeBridge,
	type RoamVilleWakeBridgeService,
} from "./roamville.ts";
import {
	keyOf,
	mayWrite,
	personMay,
	reachable,
	reachablePeers,
} from "./server/access.ts";
import { followIdeas } from "./server/ideas.ts";
import { readPet, takePet } from "./server/pets.ts";
import { followQuestions } from "./server/questions.ts";
import { talking } from "./server/state.ts";
import { visibleTo } from "./server/visible.ts";
import { botsPlugin, type RoamContext } from "./plugin.ts";
import { placeOf } from "./place.ts";
import { agentIn, describe, linkTo } from "./server/deliver.ts";
import { serveResidents } from "./server/resident.ts";
import { serveBotRules } from "./server/rules.ts";
import { BotStore, serveStore } from "./server/store.ts";
import { serveWakes, Wakes } from "./server/wakes.ts";
import { serveWatched, Watched } from "./server/watched.ts";
import {
	callsAgent,
	conversation,
	DRAW_JOB,
	DRAW_NOTE,
	olderCall,
} from "./tool-copy.ts";

const peopleOnly = (_params: unknown, principal: { kind: string }) =>
	constant(principal.kind === "person" ? allow({}) : deny("People only"));
const noBot = () => invalid("args", "That bot is gone");
const noJob = () => invalid("args", "That job is gone");
const noChat = () =>
	invalid(
		"args",
		"You were never tagged there. read_chat({}) lists your chats",
	);

export default defineFacet((host, self) => {
	let feedBridge: FeedBridgeService | undefined;
	let roamVilleBridge: RoamVilleWakeBridgeService | undefined;
	contribute(host, botsPlugin.id("feed-bridge"), (part) => {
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
	contribute(host, botsPlugin.id("roamville-bridge"), (part) => {
		const bridge = part.registry(RoamVilleWakeBridge);
		part.on(bridge, ({ value }) => {
			roamVilleBridge = value;
		});
		part.onLive(async (ctx) => {
			roamVilleBridge = bridge.value;
			try {
				await untilAborted(ctx);
			} finally {
				roamVilleBridge = undefined;
			}
		});
	});
	serveRequestTypes(self, [Question, NewBot]);
	serveWatched(host);
	serveStore(host);
	serveWakes(
		host,
		() => feedBridge,
		() => roamVilleBridge,
	);
	followQuestions(host);
	followIdeas(host);
	self.contribute(SessionRemoved, async (session: SessionId, ctx) => {
		await (await ctx.get(BotStore, {})).forgetSession({ session }, ctx);
	});

	const { currentGlobalRules } = serveBotRules(host);
	serveResidents(host, currentGlobalRules);

	contribute(host, botsPlugin.id("feed-actors"), (part) => {
		const runtime = part.registry(ServerRuntime);
		part.contribute(FeedActors, {
			kind: "bot",
			source: "bots",
			priority: 10,
			async list(ctx) {
				return runtime.value.host.root(async (root) => {
					const store = await root.get(BotStore, {});
					const { bots, work, own, jobs } = store.known.value;
					if (!bots.length) return [];
					const things = await root.get(Things, {});
					const archived = await things.archivedOf(
						{ workspaces: bots.map(({ session }) => placeOf(session)) },
						root,
					);
					const live = new Set(
						archived.filter((row) => !row.archived).map((row) => row.workspace),
					);
					return bots.flatMap((bot) => {
						if (!live.has(placeOf(bot.session))) return [];
						const workingJob = jobs.find(
							(job) => job.bot === bot.session && job.state === "working",
						);
						const busy =
							work.some((item) => item.bot === bot.session) ||
							own.includes(bot.session) ||
							!!workingJob;
						return [
							{
								id: `bot:${bot.session}`,
								kind: "bot" as const,
								handle: bot.name,
								name: bot.name,
								about: "",
								face: bot.face,
								session: bot.session,
								workspace: placeOf(bot.session),
								busy,
								...(workingJob ? { activeJob: workingJob.title } : {}),
								acceptsAuto: bot.may.curious,
								acceptsAgentMentions: bot.may.agents,
								capabilities: ["bot"],
							},
						];
					});
				}, ctx);
			},
			async wake(actorId, event, ctx) {
				if (!actorId.startsWith("bot:")) return "unclaimed";
				const session = actorId.slice("bot:".length) as SessionId;
				return runtime.value.host.root(async (root) => {
					const store = await root.get(BotStore, {});
					const bot = store.known.value.bots.find(
						(item) => item.session === session,
					);
					if (!bot) return "unclaimed" as const;
					if (event.authorKind !== "person" && !bot.may.agents)
						return "skipped" as const;
					const things = await root.get(Things, {});
					const [state] = await things.archivedOf(
						{ workspaces: [placeOf(session)] },
						root,
					);
					if (!state || state.archived) return "skipped" as const;
					const id = `feed:${event.postId}:${event.reason}:${event.authorId}`;
					return store.feedWake(
						{ bot: session, event: { ...event, id } },
						root,
					);
				}, ctx);
			},
		});
	});

	host.serve(
		Hub,
		(_params, _principal, { session }, object) => {
			const store = object.get(BotStore, {});
			const wakes = object.get(Wakes, {});
			const watched = object.get(Watched, {});
			const runtime = object.registry(ServerRuntime);
			const followers = () =>
				store.known.value.follows.filter(({ chat }) => chat === session);
			const requireDirectSender = () => {
				const current = store.known.value;
				const sender = current.bots.find((bot) => bot.session === session);
				if (!sender)
					throw invalid("args", "Only bots can use direct bot messaging");
				if (!sender.may.agents)
					throw invalid(
						"args",
						"You have 'Talk with other agents' switched off",
					);
				if (!sender.name)
					throw invalid(
						"args",
						"Set your name with introduce_yourself before messaging other bots",
					);
				return { current, sender };
			};
			return {
				here: async (_args, ctx) => ({
					bots: await runtime.value.host.root(
						(root) =>
							reachable(
								talking(store.known.value, session),
								session,
								new Set(followers().map(({ bot }) => bot)),
								root,
							),
						ctx,
					),
					follows: followers()
						.filter(({ on }) => on)
						.map(({ bot, seen }) => ({ bot, seen })),
				}),
				bots: async (_args, ctx) => {
					const { current } = requireDirectSender();
					const peers = await runtime.value.host.root(
						(root) => reachablePeers(current, session, root),
						ctx,
					);
					const { work, own, jobs } = store.known.value;
					return peers
						.filter((bot) => bot.may.agents)
						.map((bot) => ({
							session: bot.session,
							name: bot.name,
							about: "",
							busy:
								work.some((item) => item.bot === bot.session) ||
								own.includes(bot.session) ||
								jobs.some(
									(job) => job.bot === bot.session && job.state === "working",
								),
						}));
				},
				directMessage: async ({ to, message, replyTo }, ctx) => {
					const { current } = requireDirectSender();
					const trimmed = to.trim();
					const normalized = trimmed.replace(/^@/, "").toLowerCase();
					const peers = await runtime.value.host.root(
						(root) => reachablePeers(current, session, root),
						ctx,
					);
					const target = peers.find(
						(bot) =>
							bot.session === trimmed || bot.name.toLowerCase() === normalized,
					);
					if (!target)
						throw invalid("args", `No reachable bot called ${trimmed}`);
					if (!target.may.agents)
						throw invalid(
							"args",
							`@${target.name} has 'Talk with other agents' switched off`,
						);
					return store.queueDirectMessage(
						{
							from: session,
							to: target.session,
							message,
							...(replyTo !== undefined ? { replyTo } : {}),
						},
						ctx,
					);
				},
				heard: async ({ lines, tags, settled }, ctx) => {
					const bots = new Set(
						store.known.value.bots.map((bot) => bot.session),
					);
					const allowed = await runtime.value.host.root(
						(root) =>
							Promise.all(
								tags.map(
									async ({ bot, by }) =>
										bot !== session &&
										bots.has(bot) &&
										// The chat's worker only names bots its agent may tag.
										(by === null || (await personMay(by, bot, root))),
								),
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
				people: async (_args, ctx) =>
					store.known.value.work.some(({ bot }) => bot === session)
						? null
						: {
								watching: watched.chats.value.includes(session),
								around: await wakes.around({ bot: session }, ctx),
								own: store.known.value.own.includes(session),
							},
				pet: (part) =>
					takePet(
						session,
						part,
						runtime.value.dataDir,
						store.known.value.bots.map(({ face }) => face),
					),
				jobs: async () =>
					store.known.value.jobs.filter(({ bot }) => bot === session),
				takeJob: (job, ctx) => store.takeJob({ ...job, bot: session }, ctx),
				changeJob: (change, ctx) =>
					store.changeJob({ bot: session, change }, ctx),
				turnEnded: async ({ queued, kind, said, ...end }, ctx) => {
					if (!queued) await store.turnEnded({ ...end, bot: session }, ctx);
					return wakes.turnEnded({ bot: session, kind, said }, ctx);
				},
				answered: async (answer, ctx) => {
					const { request, text } = answer;
					const chat = store.known.value.work.find(
						(work) => work.bot === session && work.request === request,
					)?.chat;
					const name =
						chat && text.trim()
							? await runtime.value.host
									.root((root) => agentIn(chat, root), ctx)
									// Not reachable now: it still hears @Pi.
									.catch(() => "")
							: "";
					return store.answered(
						{ ...answer, bot: session, calls: callsAgent(text, name) },
						ctx,
					);
				},
				read: async ({ chat, before }, ctx) => {
					const mine = store.known.value.follows.filter(
						({ bot }) => bot === session,
					);
					return runtime.value.host.root(async (root) => {
						if (chat === undefined) {
							const rows = await Promise.all(
								mine
									.filter(({ on }) => on)
									.map(async (row) => {
										const { name, place } = await describe(row.chat, root);
										const link = await linkTo(row.chat, root);
										return `${row.chat} ${name}${place && ` (${place})`}${link && ` ${link}`}`;
									}),
							);
							return rows.join("\n") || "Nobody has you in a chat right now";
						}
						const found = mine.find((row) => row.chat === chat);
						if (!found) throw noChat();
						const reader = await root.get(ChatWorker, { session: found.chat });
						const { lines, older } = await reader.page(
							before === undefined ? {} : { before },
							root,
						);
						return [
							conversation(lines) || "Nothing there",
							...(older === null ? [] : [olderCall(found.chat, older)]),
						].join("\n\n");
					}, ctx);
				},
				suggest: (idea, ctx) =>
					store.suggest(
						{ ...idea, about: "", id: uuidv7(), bot: session, home: null },
						ctx,
					),
				leave: async ({ chat }, ctx) => {
					const found = store.known.value.follows.find(
						(row) => row.bot === session && row.chat === chat,
					);
					if (!found) throw noChat();
					return store.leave({ bot: session, chat: found.chat }, ctx);
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("A session's own worker only"),
				),
		},
	);

	/** Shows the bots a person may write to, as long as the page is there. */
	const follow =
		(
			person: PersonId,
			store: Reference<typeof BotStore>,
			runtime: () => ServerRuntime,
			show: (bots: FacedBot[]) => void,
		) =>
		async (ctx: RoamContext) => {
			const watch = await store.known.watch(ctx);
			let last = "";
			const next = async (bots: readonly FacedBot[]) => {
				const key = JSON.stringify(bots);
				if (key === last) return;
				last = key;
				show(await visibleTo(person, bots, runtime(), ctx));
			};
			watch.start(async (call) => {
				if (call.kind === "value") await next(call.value.bots);
			});
			await next(watch.value.bots);
			try {
				await untilAborted(ctx);
			} finally {
				await watch.stop();
			}
		};

	host.serve(
		BotsSettings,
		(_params, principal, _admitted, object) => {
			const store = object.get(BotStore, {});
			const globalRulesList = object.get(ThingsList, {
				workspace: PI_WORKSPACE,
				kind: BotRulesKind.name,
				from: "here",
			});
			const runtime = object.registry(ServerRuntime);
			const visible = object.writable<FacedBot[]>([]);
			const globalRules = object.writable<ThingId | null>(null);
			object.onLive(async (ctx) => {
				const watch = await globalRulesList.list.watch(ctx);
				const update = () => {
					const row = watch.value.rows.find(
						(item) => item.available && !item.hidden,
					);
					globalRules.set(row ? row.thing : null);
				};
				watch.start(async () => update());
				update();
				try {
					await untilAborted(ctx);
				} finally {
					await watch.stop();
				}
			});
			if (principal?.kind === "person")
				object.onLive(
					follow(
						principal.person,
						store,
						() => runtime.value,
						(bots) => visible.set(bots),
					),
				);
			return {
				globalRules: object.derive([globalRules], ([thing]) => thing),
				bots: object.derive([store.known, visible], ([{ bots }, shown]) =>
					bots
						.filter(({ session }) =>
							shown.some((bot) => bot.session === session),
						)
						.map(({ session, name, thing }) => ({
							session,
							name,
							thing: thing as ThingId,
						})),
				),
			};
		},
		{ admit: admitOwner },
	);

	host.serve(
		Taggable,
		(_params, principal, _admitted, object) => {
			const shown = object.writable<FacedBot[]>([]);
			const store = object.get(BotStore, {});
			const runtime = object.registry(ServerRuntime);
			if (principal?.kind === "person")
				object.onLive(
					follow(
						principal.person,
						store,
						() => runtime.value,
						(bots) => shown.set(bots.filter(({ name }) => name)),
					),
				);
			return {
				bots: object.derive([shown], ([bots]) => bots),
				pet: ({ name }) => readPet(name, runtime.value.dataDir),
			};
		},
		{ admit: peopleOnly },
	);

	host.serve(
		JobsPage,
		(_params, principal, _admitted, object) => {
			const shown = object.writable<FacedBot[]>([]);
			if (principal?.kind !== "person") throw noJob();
			const store = object.get(BotStore, {});
			const runtime = object.registry(ServerRuntime);
			object.onLive(
				follow(
					principal.person,
					store,
					() => runtime.value,
					(bots) => shown.set(bots),
				),
			);
			return {
				bots: object.derive([shown], ([bots]) =>
					bots.map(({ session, name }) => ({ session, name, about: "" })),
				),
				jobs: object.derive([store.known, shown], ([{ jobs }, bots]) =>
					jobs.filter(({ bot }) => bots.some(({ session }) => session === bot)),
				),
				free: object.derive([store.known], ([{ free }]) => free),
				cancel: ({ id }, ctx) => {
					const job = store.known.value.jobs.find((item) => item.id === id);
					if (!shown.value.some(({ session }) => session === job?.bot))
						throw noJob();
					return store.cancelJob({ id }, ctx);
				},
				draw: ({ bot }, ctx) => {
					if (!shown.value.some(({ session }) => session === bot))
						throw noBot();
					return store.giveJob({ bot, title: DRAW_JOB, note: DRAW_NOTE }, ctx);
				},
			};
		},
		{ admit: peopleOnly },
	);

	host.serve(
		Following,
		({ session }, _principal, _admitted, object) => {
			const store = object.get(BotStore, {});
			return {
				bots: object.derive([store.known], ([{ bots, follows, work }]) =>
					bots.flatMap((bot) => {
						const row = follows.find(
							(item) =>
								item.on && item.chat === session && item.bot === bot.session,
						);
						if (!row) return [];
						const working = work.some(
							(item) => item.bot === bot.session && item.chat === session,
						);
						const { session: id, name, face } = bot;
						return [{ session: id, name, face, working, failed: row.failed }];
					}),
				),
				untag: ({ bot }, ctx) => store.untag({ bot, chat: session }, ctx),
			};
		},
		{
			admit: ({ session }, principal, admitting) => {
				if (principal.kind !== "person") return constant(deny("People only"));
				const { answer } = admitting.get(SessionAccess, {
					session,
					callerKey: keyOf(principal.person as PersonId),
				});
				return admitting.derive([answer], ([now]) =>
					mayWrite(now) ? allow({}) : deny("Not in this chat"),
				);
			},
		},
	);
});
