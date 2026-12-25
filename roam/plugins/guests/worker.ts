import {
	allow,
	constant,
	type Context,
	contribute,
	defineFacet,
	deny,
	reportError,
	sleep,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import {
	type ConversationId,
	defineExtension,
	section,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
	shownText,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { mentionExpander } from "@earendil-works/pi-roam/v1/worker/mentions";
import { type ChatAgent, ChatAgents } from "./agent.ts";
import { listen } from "./chat/listen.ts";
import { page } from "./chat/pages.ts";
import { post } from "./chat/post.ts";
import { ChatWorker, GuestMention } from "./contract.ts";
import { hubIn, turnHub } from "./hub.ts";
import { guestsPlugin } from "./plugin.ts";
import { around, tagged } from "./tool-copy.ts";

const OPENS_WITHIN_S = 15;

export default defineFacet((host, self) => {
	let open: OpenHarness | undefined;
	let main: ConversationId | undefined;
	let changed = () => {};
	let agent = (): ChatAgent | undefined => undefined;
	const nameOf = () => agent()?.name ?? "";
	const failed = (error: unknown) => reportError("guests", error);
	const conversation = async (context: Context) =>
		main === undefined ? undefined : open?.durable.conversation(main, context);

	mentionExpander(self, GuestMention, {
		ids: ({ guest }) => [["guest", guest]],
		available: () => ({ kind: "readable" }),
		expand: async () => ({
			kind: "expanded",
			attributes: [],
			content: [{ type: "text", text: tagged(nameOf()) }],
		}),
	});
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: guestsPlugin.id("chats"),
			sections: [
				// What the window saw first stays, so a new guest never resends the prompt.
				section("guests", async ({ conversationId: id, shown }, context) => {
					if (id !== main) return;
					const kept = shownText(shown, "guests");
					if (kept !== undefined) return kept;
					const { guests } = await turnHub.here(context);
					return guests.length ? around(guests, nameOf()) : undefined;
				}),
			],
		}),
	]);

	host.serve(ChatAgents, {
		compose: (table) => () => {
			for (const { value } of table) {
				const present = value();
				if (present) return present;
			}
			return undefined;
		},
	});
	contribute(host, guestsPlugin.id("listening"), (part) => {
		const agents = part.registry(ChatAgents);
		agent = () => agents.value();
		part.on(part.registry(SessionHarness), ({ value }) => {
			open = value;
			changed();
		});
		part.on(part.registry(SessionSettings), ({ value }) => {
			main =
				value?.known && !value.ended ? conversationId(value.main) : undefined;
			changed();
		});
		part.onLive(async (context) => {
			let current = "";
			let stop: (() => Promise<unknown> | void) | undefined;
			let work = Promise.resolve();
			const hub = hubIn(context);
			const settle = async () => {
				const now = open && main !== undefined ? `${main}` : "";
				if (now === current) return;
				current = now;
				await stop?.();
				stop = undefined;
				const own = await conversation(context);
				if (!open || !own) return;
				const { durable } = open;
				const commit = <T>(read: (tx: Tx) => Promise<T>, ctx: Context) =>
					durable.commit(read, ctx);
				stop = await listen(own, commit, hub, agent, failed, context)();
			};
			changed = () => {
				work = work.then(settle).catch((error: unknown) => {
					if (!context.abortSignal?.aborted) failed(error);
				});
			};
			changed();
			try {
				await untilAborted(context);
			} finally {
				changed = () => {};
				await work;
				await stop?.();
			}
		});
	});

	host.serve(
		ChatWorker,
		() => {
			/** A chat nobody has open starts for this and needs a moment. */
			const chat = async (ctx: Context) => {
				for (let tries = 0; ; tries++) {
					const own = await conversation(ctx);
					if (open && own) return { own, open };
					if (tries === OPENS_WITHIN_S * 10)
						throw new Error("The chat is not open yet");
					await sleep(100, ctx);
				}
			};
			return {
				page: async ({ before }, ctx) =>
					page((await chat(ctx)).own, before, agent(), ctx),
				agent: async (_args, ctx) => {
					await chat(ctx);
					return nameOf();
				},
				async post(said, ctx) {
					const { own, open } = await chat(ctx);
					await post(said, own, open, agent(), ctx);
					return null;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "server" ? allow({}) : deny("The server only"),
				),
		},
	);
});
