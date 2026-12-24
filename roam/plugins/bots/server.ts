import {
	allow,
	constant,
	defineFacet,
	deny,
	invalid,
	type PersonId,
	type SessionId,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import {
	ServerRuntime,
	SessionAccess,
} from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import {
	ChatWorker,
	type FacedBot,
	Following,
	Hub,
	Taggable,
} from "./contract.ts";
import { keyOf, mayWrite, personMay, reachable } from "./server/access.ts";
import { describe, linkTo } from "./server/deliver.ts";
import { serveResidents } from "./server/resident.ts";
import { BotStore, serveStore } from "./server/store.ts";
import { conversation, olderCall } from "./tool-copy.ts";

const noChat = () =>
	invalid(
		"args",
		"You were never tagged there. read_chat({}) lists your chats",
	);

export default defineFacet((host, self) => {
	serveStore(host);
	self.contribute(SessionRemoved, async (session: SessionId, ctx) => {
		await (await ctx.get(BotStore, {})).forgetSession({ session }, ctx);
	});

	serveResidents(host);

	host.serve(
		Hub,
		(_params, _principal, { session }, object) => {
			const store = object.get(BotStore, {});
			const runtime = object.registry(ServerRuntime);
			const followers = () =>
				store.known.value.follows.filter(({ chat }) => chat === session);
			return {
				here: async (_args, ctx) => ({
					bots: await runtime.value.host.root(
						(root) =>
							reachable(
								store.known.value.bots,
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
				answered: (answer, ctx) =>
					store.answered({ ...answer, bot: session }, ctx),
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

	host.serve(
		Taggable,
		(_params, principal, _admitted, object) => {
			const store = object.get(BotStore, {});
			const runtime = object.registry(ServerRuntime);
			const shown = object.writable<FacedBot[]>([]);
			object.onLive(async (ctx) => {
				if (principal?.kind !== "person") return;
				const { person } = principal;
				const look = async (bots: readonly FacedBot[]) => {
					const may = await runtime.value.host.root(
						(root) =>
							Promise.all(
								bots.map(({ session }) => personMay(person, session, root)),
							),
						ctx,
					);
					shown.set(
						bots.flatMap(({ session, name, about, face }, index) =>
							may[index] && name ? [{ session, name, about, face }] : [],
						),
					);
				};
				const watch = await store.known.watch(ctx);
				let last = "";
				const next = async (bots: readonly FacedBot[]) => {
					const key = JSON.stringify(bots);
					if (key === last) return;
					last = key;
					await look(bots);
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
			});
			return { bots: object.derive([shown], ([bots]) => bots) };
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({}) : deny("People only")),
		},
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
