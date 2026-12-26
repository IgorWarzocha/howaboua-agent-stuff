import {
	allow,
	constant,
	defineFacet,
	deny,
	invalid,
	type PersonId,
	type Reference,
	type SessionId,
	untilAborted,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import {
	ServerRuntime,
	serveRequestTypes,
	SessionAccess,
} from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import {
	ChatWorker,
	type FacedBot,
	Following,
	Hub,
	JobsPage,
	NewBot,
	Question,
	Taggable,
} from "./contract.ts";
import { keyOf, mayWrite, personMay, reachable } from "./server/access.ts";
import { followIdeas } from "./server/ideas.ts";
import { readPet, takePet } from "./server/pets.ts";
import { followQuestions } from "./server/questions.ts";
import { talking } from "./server/state.ts";
import { visibleTo } from "./server/visible.ts";
import type { RoamContext } from "./plugin.ts";
import { agentIn, describe, linkTo } from "./server/deliver.ts";
import { serveResidents } from "./server/resident.ts";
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
	serveRequestTypes(self, [Question, NewBot]);
	serveWatched(host);
	serveStore(host);
	serveWakes(host);
	followQuestions(host);
	followIdeas(host);
	self.contribute(SessionRemoved, async (session: SessionId, ctx) => {
		await (await ctx.get(BotStore, {})).forgetSession({ session }, ctx);
	});

	serveResidents(host);

	host.serve(
		Hub,
		(_params, _principal, { session }, object) => {
			const store = object.get(BotStore, {});
			const wakes = object.get(Wakes, {});
			const watched = object.get(Watched, {});
			const runtime = object.registry(ServerRuntime);
			const followers = () =>
				store.known.value.follows.filter(({ chat }) => chat === session);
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
						{ ...idea, id: uuidv7(), bot: session, home: null },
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
					bots.map(({ session, name, about }) => ({ session, name, about })),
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
