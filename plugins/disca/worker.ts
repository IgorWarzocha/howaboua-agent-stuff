import { readFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import {
	type Context,
	contribute,
	defineFacet,
	type SessionId,
	untilAborted,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import type { DocumentId } from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	type Conversation,
	type ConversationId,
	section,
	WorkerBusy,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	type HeldThing,
	HarnessPlugins,
	type OpenHarness,
	SessionHarness,
	type SessionObjects,
	SessionSettings,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { chatAgents, fromDiscord } from "./chat-agent.ts";
import {
	type AgentSettings,
	type DiscaId,
	DiscaKind,
	type DiscaPages,
	EMPTY_DISCA_PAGES,
} from "./contract.ts";
import { defaults } from "./defaults.ts";
import type { DiscordLife } from "./discord-host.ts";
import { DISCA_GUARDIAN_CLASSIFIER } from "./guardian-policy.ts";
import { identitySections, readDiscaPageWith } from "./identity.ts";
import { createLiveStatus } from "./live-status.ts";
import { brainKickflip, freshStart } from "./memory/fresh-start.ts";
import { recall } from "./memory/recall.ts";
import { remember } from "./memory/remember.ts";
import { reminders } from "./memory/reminders.ts";
import { createNaps } from "./naps/nap.ts";
import { dreamNotices } from "./naps/dream-notice.ts";
import { dreamTool } from "./naps/dreams.ts";
import { createNight } from "./naps/night.ts";
import { residentPrompt } from "./turns/prompt.ts";
import { discaPlugin } from "./plugin.ts";
import { createResidency } from "./residency.ts";
import { serveSession } from "./session-remote.ts";
import { SETUP, setupTool } from "./setup/tool.ts";
import { GuardianActionClassifiers } from "./shared/roam-guardian-policy/policy.ts";
import { MemoryOwners } from "./shared/roam-resident/memory.ts";
import { skillsSection } from "./shared/roam-resident/skills.ts";
import { SkillReaders } from "./shared/roam-skill-readers/readers.ts";
import { BotPresent, RestOwners } from "./shared/roam-resident/resident.ts";
import {
	BotPages,
	type ResidentPages,
} from "./shared/roam-resident/page-contract.ts";
import { VoicePersonas } from "./shared/roam-voice/personas.ts";
import { PccToolPresentation } from "./shared/roam-pcc/tool-presentation.ts";
import {
	DEFERRED_TOOLS,
	DIRECT_TOOLS,
	forPcc,
	registered,
} from "./tool-names.ts";
import { restoreEffort, thinkItOver } from "./turns/effort.ts";
import { intermediateReplies, wakeSection } from "./turns/hooks.ts";

type Held = HeldThing<typeof DiscaKind>;
const homeOf = ({ ref }: Held) => withTicks(ref, "use")?.home;
const PCC_WAIT_MS = 3_000;

export default defineFacet((host, self) => {
	let open: OpenHarness | undefined;
	let main: ConversationId | undefined;
	let held: Held | undefined;
	let settings: AgentSettings = defaults;
	let hardRules = "";
	let pages: DiscaPages = EMPTY_DISCA_PAGES;
	let life: DiscordLife | undefined;
	let refresh: (() => void) | undefined;
	let sessionId: SessionId | undefined;
	let objects: SessionObjects | undefined;
	let workingFolder = async (): Promise<string | undefined> => undefined;
	/** Asks the residency to look again: something it depends on changed. */
	let changed = () => {};

	const conversation = async (
		id: ConversationId,
		context: Context,
	): Promise<Conversation | undefined> =>
		open?.durable.conversation(id, context);
	const access = () =>
		held?.ref.state.value.kind === "live"
			? withTicks(held.ref, "use")
			: undefined;
	const naps = createNaps({
		harness: () => open?.durable,
		timeZone: () => settings.timeZone,
	});
	const status = createLiveStatus(() => life);
	const night = createNight(naps, status);

	contribute(host, discaPlugin.id("tasks"), (part) => {
		// Always installed: a nap that was under way when Roam stopped still restores the conversation.
		part.contribute(HarnessPlugins, [
			defineExtension({ name: "howaboua.disca.naps", tasks: [naps.task] }),
		]);
	});
	contribute(host, discaPlugin.id("guardian-policy"), (part) => {
		part.contribute(GuardianActionClassifiers, DISCA_GUARDIAN_CLASSIFIER);
	});
	contribute(host, discaPlugin.id("pcc-tools"), (part) => {
		part.contribute(PccToolPresentation, {
			...Object.fromEntries(
				DIRECT_TOOLS.map((name) => [
					registered(name),
					{ alias: name, exposure: "direct" as const },
				]),
			),
			...Object.fromEntries(
				DEFERRED_TOOLS.map((name) => [
					registered(name),
					{ alias: name, exposure: "deferred" as const },
				]),
			),
			[SETUP]: { alias: "disca_setup", exposure: "deferred" },
		});
	});

	const isResident = () =>
		!!held && !!sessionId && homeOf(held)?.value === sessionId;

	for (const { id, registry } of chatAgents)
		contribute(host, discaPlugin.id(`agent-for-${id}`), (part) => {
			part.contribute(registry, () =>
				isResident()
					? { name: settings.name, outside: fromDiscord }
					: undefined,
			);
		});

	contribute(host, discaPlugin.id("rest-owner"), (part) => {
		part.contribute(RestOwners, () => isResident() && settings.naps);
	});

	let syncMemoryOwner: () => void = () => {};
	contribute(host, discaPlugin.id("memory-owner"), (part) => {
		const owns = part.writable(isResident());
		part.contribute(MemoryOwners, owns);
		part.contribute(SkillReaders, owns);
		syncMemoryOwner = () => {
			const next = isResident();
			if (owns.value !== next) owns.set(next);
		};
		part.onLive(async (ctx) => {
			syncMemoryOwner();
			try {
				await untilAborted(ctx);
			} finally {
				if (owns.value) owns.set(false);
			}
		});
	});

	const readDiskVoicePersona = async () => {
		const dir = await workingFolder().catch(() => undefined);
		if (!dir || !settings.files.length) return "";
		const root = resolve(dir);
		const texts = await Promise.all(
			settings.files.map(async (file) => {
				const target = resolve(root, file);
				const rel = relative(root, target);
				if (rel.startsWith("..") || isAbsolute(rel)) return "";
				return (await readFile(target, "utf8").catch(() => "")).trim();
			}),
		);
		return texts.filter(Boolean).join("\n\n");
	};
	contribute(host, discaPlugin.id("phone"), (part) => {
		const runtime = part.registry(WorkerRuntime);
		let live: Context | undefined;
		part.onLive(async (ctx) => {
			live = ctx;
			try {
				await untilAborted(ctx);
			} finally {
				live = undefined;
			}
		});
		part.contribute(VoicePersonas, () =>
			isResident()
				? {
						name: settings.name,
						about: async () => {
							if (pages.identity && live) {
								const pageText = (
									(await runtime.value.host
										.root(
											(root) => readDiscaPageWith(pages.identity, root),
											live,
										)
										.catch(() => undefined)) ?? ""
								).trim();
								if (pageText) return pageText;
							}
							return readDiskVoicePersona();
						},
					}
				: undefined,
		);
	});

	let checkBotPresent: () => boolean = () => false;
	let botPages: () => ResidentPages | undefined = () => undefined;
	contribute(host, discaPlugin.id("bot-pages"), (part) => {
		const pages = part.registry(BotPages);
		part.onLive(async (ctx) => {
			botPages = () => pages.value?.();
			try {
				await untilAborted(ctx);
			} finally {
				botPages = () => undefined;
			}
		});
	});
	contribute(host, discaPlugin.id("bots-watch"), (part) => {
		const present = part.registry(BotPresent);
		const sync = () => {
			checkBotPresent = () => !!present.value?.();
		};
		part.on(present, sync);
		part.onLive(async (context) => {
			sync();
			try {
				await untilAborted(context);
			} finally {
				checkBotPresent = () => false;
			}
		});
	});

	let pcc = false;
	// A cell session keeps the names it saw first, so they have to be right before the first turn.
	const decided = Promise.withResolvers<void>();
	setTimeout(decided.resolve, PCC_WAIT_MS).unref();
	// Starts only while PCC serves its registry.
	contribute(host, discaPlugin.id("pcc-watch"), (part) => {
		part.registry(PccToolPresentation);
		part.onLive(async (context) => {
			pcc = true;
			refresh?.();
			decided.resolve();
			try {
				await untilAborted(context);
			} finally {
				pcc = false;
				refresh?.();
			}
		});
	});

	contribute(host, discaPlugin.id("residency"), (part) => {
		const runtime = part.registry(WorkerRuntime);
		const harness = part.registry(SessionHarness);
		const sessions = part.registry(SessionSettings);
		const awake = part.writable(0);
		part.contribute(WorkerBusy, awake);
		part.on(harness, ({ value }) => {
			open = value;
			changed();
		});
		part.on(sessions, ({ value }) => {
			main =
				value?.known && !value.ended ? conversationId(value.main) : undefined;
			changed();
		});
		part.onLive(async (live) => {
			const session: SessionId = runtime.value.session;
			sessionId = session;
			syncMemoryOwner();
			refresh?.();
			workingFolder = async () => {
				const known = sessions.value;
				if (!known?.known || !open)
					throw new Error("The session location is not ready.");
				const location = await open.location(known.main, live);
				if (!location) return undefined;
				await runtime.value.host
					.root(async (ctx) => {
						const device = await ctx.get(ThisDevice.contract, {
							workspace: session,
							thing: location.machine,
						});
						if (!withTicks(device, "work"))
							throw new Error("Missing machine access.");
					}, live)
					.catch(() => {
						throw new Error(
							"The working folder must be on This device and available to this session.",
						);
					});
				return location.folder;
			};
			const residency = createResidency({
				session,
				live,
				objects: () => objects,
				night,
				housekeeping: naps,
				status,
				situation() {
					const use = access();
					const known = sessions.value;
					if (
						!use ||
						!open ||
						open.closing ||
						main === undefined ||
						!known?.known
					)
						return;
					return {
						open,
						main,
						location: [
							known.location,
							known.conversations.get(known.main)?.location,
						],
						settings,
						home: use.home.value ?? null,
						saved: use.saved.value ?? { bot: false, bridge: false },
						pages: () => pages,
						wakeWords: {
							page: () => pages.wakeWords,
							read: (id) =>
								runtime.value.host
									.root(
										(root) => readDiscaPageWith(id as DocumentId, root),
										live,
									)
									.catch(() => undefined),
						},
						storage: (folder, prepared) =>
							use.deliveryStorage(
								{ session, folder: folder ?? null, prepared },
								live,
							),
						credentials: (context) => use.credentials({ session }, context),
					};
				},
				workerDir: runtime.value.dir,
				folder: workingFolder,
				living(next) {
					life = next;
					awake.set(next ? 1 : 0);
					refresh?.();
				},
			});
			changed = residency.look;
			try {
				await residency.run();
			} finally {
				changed = () => {};
				life = undefined;
				if (sessionId === session) sessionId = undefined;
				syncMemoryOwner();
			}
		});
	});

	/** The main conversation and its threads, not dreams or a person's own branches. */
	const onDiscord = (id: ConversationId) => id === main || !!life?.isThread(id);
	const search = recall(() => main);
	const sections = identitySections(
		() => settings.files,
		() => pages,
		() => hardRules,
		() => settings.timeZone,
		onDiscord,
		(id) => (id === main ? botPages() : undefined),
	);
	const wake = wakeSection(
		() => open?.durable,
		(requestId) => life?.resident.wakeContext(requestId),
	);
	const hooks = [
		freshStart(conversation),
		reminders(conversation, (id) =>
			life?.isThread(id)
				? settings.threads.contextTokens
				: settings.contextTokens,
		),
		restoreEffort(conversation),
		intermediateReplies(
			() => open?.durable,
			async (turn, signal) => life?.resident.flushIntermediate(turn, signal),
			status.note,
		),
		...naps.hooks,
	];
	/** OpenAI providers signed in with ChatGPT instead of an API key. */
	const chatGptSignIns = new Set<string>();
	const thinkHarder = thinkItOver((provider) => chatGptSignIns.has(provider));
	thingHarness(self, ModelProvider, (things) => {
		chatGptSignIns.clear();
		for (const { ref, thing } of things) {
			if (ref.state.value.kind !== "live") continue;
			const { providerType, method } = ref.info.value;
			if (providerType === "openai" && method === "oauth")
				chatGptSignIns.add(thing);
		}
		return {};
	});
	const setup = setupTool(() => {
		const use = access();
		if (!sessionId) throw new Error("The session is not ready");
		return {
			objects,
			session: sessionId,
			thing: held?.thing as DiscaId | undefined,
			settings: use?.settings.value,
			saved: use?.saved.value,
			hardRules: use?.hardRules.value,
			pages: use?.pages.value,
			status: status.current,
		};
	});
	thingHarness(self, DiscaKind, (things, given) => {
		objects = given;
		// Blank settings made nearer by accident must not take a connected agent offline.
		held =
			things.findLast(
				(thing) => sessionId && homeOf(thing)?.value === sessionId,
			) ?? things.at(-1);
		syncMemoryOwner();
		const use = held && withTicks(held.ref, "use");
		if (!use) {
			changed();
			return {
				description: "Set yourself up as a regular on Discord",
				tools: [setup],
			};
		}
		settings = use.settings.value;
		hardRules = use.hardRules.value;
		pages = use.pages.value;
		const agent = life?.resident.agent;
		const { prompt, filter } = residentPrompt(
			[
				...sections,
				skillsSection(
					() => (checkBotPresent() ? undefined : sessionId),
					"disca_skills",
				),
				section("discord", ({ conversationId: id }) =>
					onDiscord(id) ? agent?.instructions : undefined,
				),
				wake,
				naps.section,
				dreamNotices(() => pcc),
			],
			(id) => id === main,
			() => !!botPages(),
		);
		return {
			description: "Your memory, your Discord life and fresh starts",
			tools: [
				setup,
				...[
					remember,
					search,
					brainKickflip,
					thinkHarder,
					naps.tool,
					...(isResident() && settings.naps && settings.dreams
						? [
								dreamTool((spell, markdown, ctx) =>
									use.saveDream({ spell, markdown }, ctx),
								),
							]
						: []),
					...(agent?.tools ?? []),
				].map((tool) => (pcc ? forPcc(tool) : tool)),
			],
			prompt,
			hooks: [...hooks, filter],
			ready: () => decided.promise,
			again: (again) => {
				refresh = again;
				const stop = againWhen<unknown, unknown>(
					[
						use.settings,
						use.saved,
						use.pages,
						use.hardRules,
						...things.flatMap((thing) => homeOf(thing) ?? []),
					],
					(...values) => JSON.stringify(values),
				)(() => {
					syncMemoryOwner();
					again();
					changed();
				});
				changed();
				return () => {
					if (refresh === again) refresh = undefined;
					stop();
				};
			},
		};
	});

	serveSession(
		host,
		() => life,
		status,
		async (context) =>
			main === undefined ? undefined : conversation(main, context),
	);
});
