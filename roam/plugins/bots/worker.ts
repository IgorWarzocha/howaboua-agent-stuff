import {
	allow,
	constant,
	type Context,
	contribute,
	defineFacet,
	deny,
	reportError,
	type SessionId,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import {
	type ConversationId,
	defineExtension,
	section,
	type Tx,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	HarnessPlugins,
	type OpenHarness,
	SessionHarness,
	type SessionObjects,
	SessionSettings,
	shownText,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { mentionExpander } from "@earendil-works/pi-roam/v1/worker/mentions";
import { answers, catchUp } from "./bot/answers.ts";
import {
	introduceTool,
	keepsItsName,
	nameHome,
	residentSections,
	usable,
	withoutIntroduction,
} from "./bot/resident.ts";
import { jobsTool, keepsGoing } from "./bot/jobs.ts";
import { resting } from "./bot/rest.ts";
import { skillsSection } from "./bot/skills.ts";
import { botTools } from "./bot/tools.ts";
import { listen } from "./chat/listen.ts";
import { page } from "./chat/pages.ts";
import { post } from "./chat/post.ts";
import { BotKind, BotMention, ChatWorker, type Rest } from "./contract.ts";
import { hubIn, turnHub } from "./hub.ts";
import { botsPlugin } from "./plugin.ts";
import { around, DESCRIPTION, TAGGED } from "./tool-copy.ts";

export default defineFacet((host, self) => {
	let open: OpenHarness | undefined;
	let main: ConversationId | undefined;
	let images: ReturnType<Parameters<typeof introduceTool>[1]> | undefined;
	let session: SessionId | undefined;
	let changed = () => {};
	let rest: (() => Rest) | undefined;
	let home: { name: string; here: SessionObjects["here"] } | undefined;
	let named = () => {};
	const failed = (error: unknown) => reportError("bots", error);
	const conversation = async (id: number | undefined, context: Context) =>
		id !== undefined && id === main
			? open?.durable.conversation(id as ConversationId, context)
			: undefined;

	mentionExpander(self, BotMention, {
		ids: ({ session }) => [["session", session]],
		available: () => ({ kind: "readable" }),
		expand: async () => ({
			kind: "expanded",
			attributes: [],
			content: [{ type: "text", text: TAGGED }],
		}),
	});

	const quiet = resting(conversation, () => rest?.());
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: botsPlugin.id("chats"),
			sections: [
				// What the window saw first stays, so a new bot never resends the prompt.
				section("bots", async ({ conversationId: id, shown }, context) => {
					if (id !== main) return;
					const kept = shownText(shown, "bots");
					if (kept !== undefined) return kept;
					const { bots } = await turnHub.here(context);
					return bots.length ? around(bots) : undefined;
				}),
			],
			hooks: [
				answers(conversation, turnHub, failed),
				quiet.hooks,
				keepsGoing(conversation, turnHub, () => !!rest, failed),
			],
			// Always there, so a rest planned before a restart still happens.
			tasks: [quiet.task],
		}),
	]);

	contribute(host, botsPlugin.id("listening"), (part) => {
		const harness = part.registry(SessionHarness);
		const settings = part.registry(SessionSettings);
		const runtime = part.registry(WorkerRuntime);
		part.on(runtime, ({ value }) => {
			images = value.images;
			session = value.session;
		});
		part.on(harness, ({ value }) => {
			open = value;
			changed();
		});
		part.on(settings, ({ value }) => {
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
				const own = await conversation(main, context);
				if (!open || !own) return;
				const { durable } = open;
				const commit = <T>(read: (tx: Tx) => Promise<T>, ctx: Context) =>
					durable.commit(read, ctx);
				await catchUp(own, commit, hub, context).catch(failed);
				stop = await listen(own, commit, hub, failed, context)();
			};
			changed = () => {
				work = work.then(settle).catch((error: unknown) => {
					if (!context.abortSignal?.aborted) failed(error);
				});
			};
			changed();
			named = () => {
				if (home) void nameHome(home.name, home.here, context).catch(failed);
			};
			named();
			try {
				await untilAborted(context);
			} finally {
				named = changed = () => {};
				await work;
				await stop?.();
			}
		});
	});

	host.serve(
		ChatWorker,
		() => {
			const chat = async (ctx: Context) => {
				const own = await conversation(main, ctx);
				if (!open || !own) throw new Error("The chat is not open yet");
				return { own, open };
			};
			return {
				page: async ({ before }, ctx) =>
					page((await chat(ctx)).own, before, ctx),
				async post(said, ctx) {
					const { own, open } = await chat(ctx);
					await post(said, own, open, ctx);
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

	const tools = [jobsTool(turnHub), ...botTools(turnHub)];
	thingHarness(self, BotKind, (things, { here }) => {
		const own = things.at(-1);
		const use = own && usable(own);
		rest = use && (() => use.rest.value);
		home = use && { name: use.handle.value, here };
		named();
		if (!use) return {};
		return {
			description: DESCRIPTION,
			tools: [introduceTool(use, () => images!), ...tools],
			prompt: [...residentSections(use), skillsSection(() => session)],
			hooks: [withoutIntroduction, keepsItsName],
			again: againWhen([use.handle, use.rules], (text) => text),
		};
	});
});
