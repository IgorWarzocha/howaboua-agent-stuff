import {
	arr,
	bool,
	invalid,
	method,
	nul,
	obj,
	reportError,
	SessionId,
	str,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { Line, Tag } from "../contract.ts";
import { botsPlugin, type RoamContext, type RoamFacetHost } from "../plugin.ts";
import { AGENT } from "../tool-copy.ts";
import { deliver, stop } from "./deliver.ts";
import {
	answered,
	forgetBot,
	forgetSession,
	heard,
	leave,
	nobody,
	State,
	untag,
	upgrade,
} from "./state.ts";

const RETRY_MS = 20_000;
const ALL = "all";

const Stored = botsPlugin.document("chats", {
	version: 2,
	migrate: upgrade,
	keyed: true,
	persist: true,
	schema: State,
	initial: nobody,
	checkpointWhen: (_state, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
});

const Pair = obj({ bot: SessionId, chat: SessionId });
export const BotStore = botsPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		known: State,
		/** Also renames. */
		setBot: method(
			obj({
				session: SessionId,
				name: str(),
				thing: str(),
				about: str(),
				face: str(),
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
			obj({ bot: SessionId, request: str(), text: str(), failed: bool() }),
			nul(),
		),
		untag: method(Pair, nul()),
		/** The bot goes by itself, in the middle of its own turn. */
		leave: method(Pair, nul()),
	},
});

export function serveStore(host: RoamFacetHost) {
	host.serve(BotStore, (_params, self) => {
		const documents = self.document(Stored);
		const state = documents.at(ALL);
		const runtime = self.registry(ServerRuntime);
		let live: RoamContext | undefined;
		let sending: Promise<void> | undefined;
		let retry: ReturnType<typeof setTimeout> | undefined;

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
					const arrived =
						name !== undefined &&
						(await deliver(item, name, target, runtime.value, ctx));
					await documents.change(
						ALL,
						(draft) => {
							draft.outgoing = draft.outgoing.filter(
								({ id }) => id !== item.id,
							);
							// Archived or removed: nobody follows from or to there any more.
							if (!arrived) untag(draft, item.bot, item.chat);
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
		self.onLive(async (ctx) => {
			live = ctx;
			flush();
			try {
				await untilAborted(ctx);
			} finally {
				live = undefined;
				clearTimeout(retry);
			}
		});

		const change = async (edit: (draft: State) => void, ctx: RoamContext) => {
			await documents.change(ALL, (draft) => edit(draft as State), ctx);
			flush();
			return null;
		};
		return {
			known: state,
			setBot: (bot, ctx) =>
				change((draft) => {
					const same = (name: string) =>
						!!name && name.toLowerCase() === bot.name.toLowerCase();
					if (
						same(AGENT) ||
						draft.bots.some(
							({ session, name }) => session !== bot.session && same(name),
						)
					)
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
		};
	});
}
