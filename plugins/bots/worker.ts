import {
	allow,
	constant,
	type Context,
	contribute,
	defineFacet,
	deny,
	reportError,
	type SessionId,
	sleep,
	type Static,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import {
	conversationId,
	conversationKey,
	inputDraft,
	type ModelChoice,
} from "@earendil-works/pi-roam/v1/harness";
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
	type HeldThing,
	type OpenHarness,
	SessionHarness,
	type SessionObjects,
	SessionSettings,
	shownText,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { mentionExpander } from "@earendil-works/pi-roam/v1/worker/mentions";
import {
	BotChatAgents,
	BotPresent,
	type ChatAgent,
	composeChatAgents,
	contributeChatAgent,
	RestOwners,
} from "./agent.ts";
import { answers, catchUp } from "./bot/answers.ts";
import {
	BotPages,
	type ResidentPages,
} from "./shared/roam-resident/page-contract.ts";
import {
	introduceTool,
	keepsItsName,
	nameHome,
	readPageWith,
	residentPrompt,
	usable,
} from "./bot/resident.ts";
import { folderUse } from "./bot/folder.ts";
import { jobsTool, keepsGoing } from "./bot/jobs.ts";
import { quietTurns } from "./bot/quiet.ts";
import { resting } from "./bot/rest.ts";
import { submitHome } from "./shared/roam-home/worker.ts";
import { persistentWaits } from "./shared/roam-waits/worker.ts";
import { skillsSection } from "./shared/roam-resident/skills.ts";
import { botTools, directBotTools, suggestTool } from "./bot/tools.ts";
import { threadLaunches } from "./bot/threads.ts";
import { startTurn, tell } from "./bot/turn.ts";
import { listen } from "./chat/listen.ts";
import { page } from "./chat/pages.ts";
import { startsTurn } from "./chat/spoken.ts";
import { post } from "./chat/post.ts";
import {
	BotKind,
	BotMention,
	BotRulesKind,
	ChatWorker,
	type Rest,
	Welcome,
} from "./contract.ts";
import { hubIn, turnHub } from "./hub.ts";
import { botsPlugin, type RoamContext } from "./plugin.ts";
import { around, DESCRIPTION, tagged } from "./tool-copy.ts";
import { type ImageSource, ImageSources } from "./shared/roam-media/images.ts";
import { VoicePersonas } from "./voice.ts";

const OPENS_WITHIN_S = 15;

export default defineFacet((host, self) => {
	let open: OpenHarness | undefined;
	let main: ConversationId | undefined;
	let images: ReturnType<Parameters<typeof introduceTool>[1]> | undefined;
	let session: SessionId | undefined;
	let changed = () => {};
	let rest: (() => Rest) | undefined;
	let home:
		| { name: string; here: SessionObjects["here"]; pages: () => ResidentPages }
		| undefined;
	let named = () => {};
	let about = async (_ctx: RoamContext) => "";
	let agent = (): ChatAgent | undefined => undefined;
	let restDelegated = () => false;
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
			content: [{ type: "text", text: tagged(agent()?.name ?? "") }],
		}),
	});

	const quiet = quietTurns(persistentWaits(host, botsPlugin));
	const rests = resting(
		conversation,
		() => rest?.(),
		quiet.note,
		async (context) => !!(await turnHub.people(context))?.around,
		() => restDelegated(),
	);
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
				threadLaunches((id) => id === main && !!home),
				quiet.hooks((id) => id === main),
				rests.hooks,
				keepsGoing(
					conversation,
					turnHub,
					() => !!rest,
					failed,
					(entry) => !!agent()?.outside?.(entry),
				),
			],
			// Always there, so a rest planned before a restart still happens.
			tasks: [rests.task, quiet.task],
		}),
	]);

	/** In its own chat the bot is who people talk to. */
	const resident = () =>
		home?.name ? { name: home.name, outside: startsTurn } : undefined;
	host.serve(BotChatAgents, { compose: composeChatAgents });
	host.serve(RestOwners, {
		compose: (table) => () => table.some(({ value }) => value()),
	});
	host.serve(BotPresent, {
		compose: (table) => () => table.some(({ value }) => value()),
	});
	host.serve(BotPages, { compose: (table) => () => table[0]?.value() });
	contribute(host, botsPlugin.id("page-ids"), (part) => {
		part.contribute(BotPages, () => home?.pages());
	});
	contributeChatAgent(host, botsPlugin.id("resident"), resident);
	contribute(host, botsPlugin.id("present"), (part) => {
		part.contribute(BotPresent, () => !!home);
	});
	contribute(host, botsPlugin.id("phone"), (part) => {
		let live: RoamContext | undefined;
		part.onLive(async (ctx) => {
			live = ctx;
			try {
				await untilAborted(ctx);
			} finally {
				live = undefined;
			}
		});
		// A call isn't a turn, so it reads the page beside them.
		part.contribute(
			VoicePersonas,
			() =>
				home && {
					name: home.name,
					about: async () => (live ? about(live) : ""),
				},
		);
	});
	contribute(host, botsPlugin.id("listening"), (part) => {
		const agents = part.registry(BotChatAgents);
		const owners = part.registry(RestOwners);
		agent = () => agents.value();
		restDelegated = () => owners.value();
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
				stop = await listen(own, commit, hub, agent, failed, context)();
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
			/** A chat nobody has open starts for this and needs a moment. */
			const chat = async (ctx: Context) => {
				for (let tries = 0; ; tries++) {
					const own = await conversation(main, ctx);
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
					return agent()?.name ?? "";
				},
				async model(_args, ctx) {
					const { model, thinkingLevel } = await (
						await chat(ctx)
					).own.agent(ctx);
					return model
						? ({
								provider: model.provider,
								model: model.modelId,
								thinking: thinkingLevel ?? "off",
								// Durable names them as plain text.
							} as Static<typeof ModelChoice>)
						: null;
				},
				async folder(_args, ctx) {
					const { open } = await chat(ctx);
					const at = await open.location(conversationKey(main!), ctx);
					const env = at && (await open.env(at, ctx));
					return env ? folderUse(env, ctx) : { times: [], known: Date.now() };
				},
				async tell(turn, ctx) {
					await tell((await chat(ctx)).own, turn, ctx);
					return null;
				},
				async turn(turn, ctx) {
					return startTurn((await chat(ctx)).own, turn, ctx);
				},
				async welcome({ text, requestId }, ctx) {
					const { own } = await chat(ctx);
					const draft = inputDraft(
						{ kind: "plugin", plugin: botsPlugin.name, name: "Bots" },
						text,
						[],
						{ kind: Welcome.kind, data: {} },
					);
					await submitHome(own, { ...draft, requestId }, ctx);
					return null;
				},
				async post(said, ctx) {
					return post(said, (await chat(ctx)).own, agent(), ctx);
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

	let placeRules: readonly HeldThing<typeof BotRulesKind>[] = [];
	thingHarness(self, BotRulesKind, (things) => {
		placeRules = things;
		return {};
	});

	let imageSources: readonly ImageSource[] = [];
	contribute(host, botsPlugin.id("image-sources"), (part) => {
		const sources = part.registry(ImageSources);
		const sync = () => {
			imageSources = sources.value ?? [];
		};
		part.on(sources, sync);
		part.onLive(async (ctx) => {
			sync();
			try {
				await untilAborted(ctx);
			} finally {
				imageSources = [];
			}
		});
	});

	const suggest = suggestTool(turnHub);
	const direct = directBotTools(turnHub);
	const tools = [
		quiet.tool,
		jobsTool(turnHub, quiet.mustTell),
		...botTools(turnHub),
	];
	thingHarness(self, BotKind, (things, { here }) => {
		const own = things.at(-1);
		const use = own && usable(own);
		rest = use && (() => use.rest.value);
		home = use && {
			name: use.handle.value,
			here,
			pages: () => {
				const { me, people, workingRules, curious } = use.pages.value;
				return { identity: me, members: people, workingRules, curious };
			},
		};
		about = async (ctx) => (use ? readPageWith(use.pages.value.me, ctx) : "");
		named();
		if (!use) return {};
		const { prompt, introduction } = residentPrompt(
			use,
			() => placeRules,
			skillsSection(() => session),
			(id) => id === main,
		);
		return {
			description: DESCRIPTION,
			tools: [
				introduceTool(
					use,
					() => images!,
					() => imageSources,
				),
				...tools,
				...(use.may.value.agents ? direct : []),
				...(use.may.value.ideas ? [suggest] : []),
			],
			prompt,
			hooks: [introduction, keepsItsName],
			again: againWhen([use.handle, use.rules, use.may], JSON.stringify),
		};
	});
});
