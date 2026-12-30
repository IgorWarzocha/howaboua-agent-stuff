import { readFile, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import {
	arr,
	contribute,
	type Context,
	defineFacet,
	forbidden,
	invalid,
	method,
	nul,
	nullable,
	obj,
	SessionId,
	str,
	until,
	untilAborted,
	withAbortSignal,
	withTicks,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	callerKey,
	ServerRuntime,
	serveRequestTypes,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	AgentSettings,
	ConnectRequest,
	DiscaId,
	DiscaKind,
	DiscaPages,
	DiscaRules,
	DiscaSession,
	DISCA_PAGES,
	EMPTY_DISCA_PAGES,
} from "./contract.ts";
import { defaults, upgradeSettings } from "./defaults.ts";
import { discaPlugin } from "./plugin.ts";
import { residentPages } from "./shared/roam-resident/pages.ts";
import {
	FeedActors,
	type FeedWakeEvent,
} from "./shared/roam-feed-actors/actors.ts";
import {
	allowReading,
	checkToken,
	DiscordRefusal,
	lookAround,
} from "./setup/bot-account.ts";
import { problems } from "./setup/check.ts";
import { ensureDiscaSkills, hideWritingSkills } from "./setup/skills.ts";
import { DeliveryStorage, planStorage } from "./delivery-storage.ts";
import { saveDream } from "./setup/dream-pages.ts";
import { readBotEnv } from "./setup/env.ts";
import {
	applyTune,
	ensureDiscaPages,
	importDiskPagesFromFolder,
} from "./setup/pages.ts";

const MAX_ENV_BYTES = 64 * 1024;
const RETRY_MS = 15_000;
const HIDE_RETRY_MS = 5 * 60_000;

const pause = (ms: number, signal: AbortSignal) =>
	new Promise<void>((done) => {
		const timer = setTimeout(done, ms);
		signal.addEventListener(
			"abort",
			() => {
				clearTimeout(timer);
				done();
			},
			{ once: true },
		);
	});
const DISCORD_MS = 20_000;

function assertUnchanged(before: DiscaPages, after: DiscaPages) {
	if (DISCA_PAGES.some((page) => before[page] !== after[page]))
		throw invalid("args", "Pages changed. Reopen settings.");
}

export const EMPTY_STORED = {
	settings: defaults,
	home: null as SessionId | null,
	storage: "fresh" as DeliveryStorage,
	bot: "",
	bridge: "",
	hardRules: "",
	pages: EMPTY_DISCA_PAGES,
};

export function migrateStored(old: unknown) {
	const before = old as {
		settings?: Partial<AgentSettings>;
		home?: SessionId | null;
		bot?: string;
		bridge?: string;
		hardRules?: string;
		pages?: Partial<DiscaPages>;
	};
	return {
		home: before.home ?? null,
		storage: (before.home ? "legacy" : "fresh") as DeliveryStorage,
		bot: before.bot ?? "",
		bridge: before.bridge ?? "",
		hardRules: before.hardRules ?? "",
		pages: { ...EMPTY_DISCA_PAGES, ...before.pages },
		settings: upgradeSettings(before.settings ?? {}),
	};
}

const Stored = discaPlugin.thingValue(DiscaKind, "agent", {
	version: 4,
	// Version 1 had no context limits, threads or side model. Version 2 had no hardRules or Roam Pages.
	migrate: migrateStored,
	schema: obj({
		settings: AgentSettings,
		home: nullable(SessionId),
		storage: DeliveryStorage,
		bot: str(),
		bridge: str(),
		hardRules: DiscaRules,
		pages: DiscaPages,
	}),
	empty: EMPTY_STORED,
});

const AwakeState = obj({
	items: arr(obj({ thing: DiscaId, session: SessionId })),
});

const NamesState = obj({
	items: arr(obj({ thing: DiscaId, name: str() })),
});

/** The sessions whose agent has to be awake. Roam starts no session by itself, so the server holds these open. */
const Awake = discaPlugin.document("awake", {
	version: 1,
	keyed: true,
	persist: true,
	schema: AwakeState,
	initial: () => ({ items: [] }),
	checkpointWhen: () => true,
});
/** Persisted names by thing id so Feed lists awake agents right after a restart. */
const Names = discaPlugin.document("names", {
	version: 1,
	keyed: true,
	persist: true,
	schema: NamesState,
	initial: () => ({ items: [] }),
	checkpointWhen: () => true,
});
const AwakeSessions = discaPlugin.local("awake-sessions", {
	version: 1,
	params: {},
	members: {
		known: AwakeState,
		names: NamesState,
		set: method(
			obj({
				thing: DiscaId,
				session: nullable(SessionId),
				name: nullable(str()),
			}),
			nul(),
		),
		/** Its chat was deleted for good. */
		forget: method(obj({ session: SessionId }), nul()),
	},
});

const feedWakePrompt = (event: FeedWakeEvent) => {
	const verb =
		event.reason === "mention"
			? "mentioned you"
			: event.reason === "reply"
				? "replied to you"
				: "quoted you";
	return [
		`Feed: ${event.authorName} (@${event.authorHandle}) ${verb} on post ${event.postId}.`,
		event.excerpt ? `> ${event.excerpt}` : "",
		`This is from Roam Feed, not Discord. If available, read the thread first (action: "thread", post_id: "${event.postId}"). Answer there after reading it. For a separate Discord follow-up, use discord_send with an explicit destination.`,
	]
		.filter(Boolean)
		.join("\n");
};

export default defineFacet((host, self) => {
	const { peerPages, checkAdoption } = residentPages(
		host,
		"disca",
		async (workspace, thing, ctx) => {
			const ref = await ctx.get(DiscaKind.contract, { thing, workspace });
			const read = withTicks(ref, "use") ?? withTicks(ref, "read");
			if (!read) return;
			const home = await until(read.home, () => true, ctx);
			if (home && String(home) !== workspace) return;
			return until(read.pages, () => true, ctx);
		},
	);
	async function reusePages(
		session: SessionId,
		pages: DiscaPages,
		ctx: Parameters<typeof peerPages>[1],
	) {
		if (DISCA_PAGES.every((page) => pages[page])) return pages;
		const shared = await peerPages(session, ctx);
		const next = { ...pages };
		for (const page of DISCA_PAGES) {
			if (page === "emoji" || page === "wakeWords") continue;
			const id = shared[page];
			if (id && !next[page]) next[page] = id;
		}
		return next;
	}
	serveRequestTypes(self, [ConnectRequest]);
	host.serve(AwakeSessions, (_params, self) => {
		const documents = self.document(Awake);
		const nameDocs = self.document(Names);
		const list = documents.at("all");
		const knownNames = nameDocs.at("all");
		const runtime = self.registry(ServerRuntime);
		const held = new Map<SessionId, AbortController>();
		let live: Context | undefined;
		/** Better Skills may come later, or never. */
		const hideGuide = async (
			session: SessionId,
			signal: AbortSignal,
			context: Context,
		) => {
			while (!signal.aborted) {
				const hidden = await runtime.value.host
					.root(
						(root) => hideWritingSkills(session, root),
						withAbortSignal(signal, context),
					)
					.then(
						() => true,
						() => false,
					);
				if (hidden) return;
				await pause(HIDE_RETRY_MS, signal);
			}
		};
		const hold = async (
			session: SessionId,
			signal: AbortSignal,
			context: Context,
		) => {
			while (!signal.aborted) {
				await runtime.value.host
					.root(
						async (root) => {
							// A held remote keeps the worker running. It ends with the worker, and the next round starts another.
							const agent = await root.get(DiscaSession, { session });
							await until(
								agent.state,
								({ kind }) => kind !== "live" && kind !== "loading",
								root,
							);
						},
						withAbortSignal(signal, context),
					)
					.catch(() => {});
				await pause(RETRY_MS, signal);
			}
		};
		const follow = () => {
			const wanted = new Set(
				live ? list.value.items.map(({ session }) => session) : [],
			);
			for (const [session, controller] of held)
				if (!wanted.has(session)) {
					controller.abort();
					held.delete(session);
				}
			for (const session of wanted)
				if (live && !held.has(session)) {
					const controller = new AbortController();
					held.set(session, controller);
					void hold(session, controller.signal, live);
					void hideGuide(session, controller.signal, live);
				}
		};
		self.on(list, follow);
		self.onLive(async (context) => {
			live = context;
			follow();
			try {
				await untilAborted(context);
			} finally {
				live = undefined;
				follow();
			}
		});
		return {
			known: list,
			names: knownNames,
			set: async ({ thing, session, name }, ctx) => {
				await documents.change(
					"all",
					(draft) => {
						draft.items = [
							...draft.items.filter((item) => item.thing !== thing),
							...(session ? [{ thing, session }] : []),
						];
					},
					ctx,
				);
				await nameDocs.change(
					"all",
					(draft) => {
						draft.items = [
							...draft.items.filter((item) => item.thing !== thing),
							...(name ? [{ thing, name }] : []),
						];
					},
					ctx,
				);
				return null;
			},
			forget: async ({ session }, ctx) => {
				await documents.change(
					"all",
					(draft) => {
						draft.items = draft.items.filter(
							(item) => item.session !== session,
						);
					},
					ctx,
				);
				return null;
			},
		};
	});
	contribute(host, discaPlugin.id("awake"), (part) => {
		const awake = part.get(AwakeSessions, {});
		part.contribute(SessionRemoved, async (session: SessionId, ctx) => {
			await awake.forget({ session }, ctx);
		});
	});

	contribute(host, discaPlugin.id("feed-actors"), (part) => {
		const runtime = part.registry(ServerRuntime);
		part.contribute(FeedActors, {
			kind: "bot",
			source: "disca",
			priority: 20,
			async list(ctx) {
				return runtime.value.host.root(async (root) => {
					const awake = await root.get(AwakeSessions, {});
					const items = awake.known.value.items;
					if (!items.length) return [];
					const things = await root.get(Things, {});
					const archived = await things.archivedOf(
						{
							workspaces: items.map(
								({ session }) => session as unknown as WorkspaceId,
							),
						},
						root,
					);
					const live = new Set(
						archived.filter((row) => !row.archived).map((row) => row.workspace),
					);
					const active = items.filter(({ session }) =>
						live.has(session as unknown as WorkspaceId),
					);
					const byThing = new Map(
						awake.names.value.items.map(({ thing, name }) => [thing, name]),
					);
					return active.map(({ thing, session }) => {
						const name = byThing.get(thing) || defaults.name;
						return {
							id: `bot:${session}`,
							kind: "bot" as const,
							handle: name,
							name,
							about: "Discord regular",
							face: "",
							session,
							workspace: session as unknown as WorkspaceId,
							acceptsAuto: false,
							capabilities: ["discord"],
						};
					});
				}, ctx);
			},
			async wake(actorId, event, ctx) {
				if (!actorId.startsWith("bot:")) return "unclaimed";
				const session = actorId.slice("bot:".length) as SessionId;
				return runtime.value.host.root(async (root) => {
					const awake = await root.get(AwakeSessions, {});
					if (!awake.known.value.items.some((item) => item.session === session))
						return "unclaimed" as const;
					const things = await root.get(Things, {});
					const [state] = await things.archivedOf(
						{ workspaces: [session as unknown as WorkspaceId] },
						root,
					);
					if (!state || state.archived) return "skipped" as const;
					const control = await root.get(SessionControl, { session });
					await control.send(
						{
							text: feedWakePrompt(event),
							author: {
								kind: "plugin",
								plugin: discaPlugin.name,
								name: "Feed",
							},
							requestId: `${discaPlugin.id("feed")}:${event.postId}:${event.reason}:${event.authorId}`,
							whenBusy: "followUp",
						},
						root,
					);
					return "queued" as const;
				}, ctx);
			},
		});
	});

	thingServer(host, DiscaKind, {
		values: [Stored],
		making: async ({ thing }, ctx) => {
			await Stored.start(thing, EMPTY_STORED, ctx);
		},
		deleted: async (thing, ctx) => {
			await (
				await ctx.get(AwakeSessions, {})
			).set({ thing, session: null, name: null }, ctx);
		},
		implement: ({ self, thing }) => {
			const stored = Stored.at(self, thing);
			const secrets = self.get(Secrets, {});
			const awake = self.get(AwakeSessions, {});
			const things = self.get(Things, {});
			type Ctx = Parameters<typeof stored.update>[1];
			const publish = async (ctx: Ctx) => {
				const { settings, home } = stored.value.value;
				await awake.set(
					{
						thing,
						session: settings.discord.enabled ? home : null,
						name: settings.name,
					},
					ctx,
				);
			};
			const check = (settings: AgentSettings) => {
				const found = problems(settings);
				if (found.length) throw invalid("args", found.join(" "));
			};
			const keep = async (name: "bot" | "bridge", value: string, ctx: Ctx) => {
				const before = stored.value.value[name];
				const token = value
					? await secrets.put(
							{ thing, value: new TextEncoder().encode(value) },
							ctx,
						)
					: "";
				await stored.update((draft) => ({ ...draft, [name]: token }), ctx);
				if (before)
					await secrets.remove({ thing, token: before as never }, ctx);
			};
			const reveal = async (token: string, ctx: Ctx) =>
				token
					? withSecret(
							secrets,
							{ thing, token: token as never },
							(bytes) => new TextDecoder().decode(bytes),
							ctx,
						)
					: "";
			const askDiscord = async <T>(
				ask: (signal: AbortSignal) => Promise<T>,
				ctx: Ctx,
			) => {
				const limit = AbortSignal.timeout(DISCORD_MS);
				try {
					return await ask(
						ctx.abortSignal ? AbortSignal.any([ctx.abortSignal, limit]) : limit,
					);
				} catch (error) {
					if (error instanceof DiscordRefusal)
						throw invalid("args", error.message);
					if (limit.aborted)
						throw invalid("args", "Discord didn’t answer. Try again.");
					throw error;
				}
			};
			const botToken = async (ctx: Ctx) => {
				const token = await reveal(stored.value.value.bot, ctx);
				if (!token) throw invalid("args", "Paste the bot token first.");
				return token;
			};
			const assertPagesSession = async (
				session: SessionId,
				principal: NonNullable<Ctx["principal"]>,
				ctx: Ctx,
			) => {
				const currentHome = stored.value.value.home;
				if (currentHome !== null) {
					if (currentHome !== session)
						throw forbidden("disca: this session is not where the agent lives");
					return;
				}
				const answer = await things.answerOf(
					{
						workspace: session as unknown as WorkspaceId,
						thing,
						callerKey: callerKey(principal),
					},
					ctx,
				);
				if (answer?.depth !== 0)
					throw forbidden(
						"disca: this settings thing does not live in this session",
					);
			};
			return {
				lookAround: async (_, ctx) => {
					const token = await botToken(ctx);
					return askDiscord((signal) => lookAround(token, signal), ctx);
				},
				allowReading: async (_, ctx) => {
					const token = await botToken(ctx);
					await askDiscord((signal) => allowReading(token, signal), ctx);
					return null;
				},
				settings: () =>
					self.derive([stored.value], ([value]) => value.settings),
				saved: () =>
					self.derive([stored.value], ([value]) => ({
						bot: !!value.bot,
						bridge: !!value.bridge,
					})),
				home: () => self.derive([stored.value], ([value]) => value.home),
				hardRules: () =>
					self.derive([stored.value], ([value]) => value.hardRules),
				pages: () => self.derive([stored.value], ([value]) => value.pages),
				saveDream: async ({ markdown, spell }, ctx) => {
					const { home, settings } = stored.value.value;
					if (
						!home ||
						!settings.naps ||
						!settings.dreams ||
						ctx.principal?.kind !== "worker" ||
						ctx.principal.session !== home
					)
						throw forbidden("Dreams are off for this session.");
					return saveDream(things, home, spell, markdown, ctx);
				},
				adoptPage: async (args, ctx) => {
					if (!ctx.principal) throw forbidden("Missing owner.");
					await assertPagesSession(args.session, ctx.principal, ctx);
					await checkAdoption(args, ctx);
					return stored.update((value) => {
						if (value.pages[args.page] !== args.expected)
							throw invalid(
								"args",
								"The Discord pages changed. Reopen settings.",
							);
						return {
							...value,
							pages: { ...value.pages, [args.page]: args.replacement },
						};
					}, ctx);
				},
				setHardRules: async ({ rules }, ctx) => {
					await stored.update((draft) => ({ ...draft, hardRules: rules }), ctx);
					return null;
				},
				ensurePages: async ({ session, name }, ctx) => {
					const principal = ctx.principal;
					if (principal?.kind === "worker") {
						if (principal.session !== session)
							throw forbidden("disca: session mismatch");
					} else if (principal?.kind !== "person") {
						throw forbidden(
							"disca: only the home session or an admin may ensure pages",
						);
					}
					await assertPagesSession(session, principal, ctx);
					const by =
						principal.kind === "person"
							? ({ kind: "person", person: principal.person } as const)
							: ({ kind: "plugin", plugin: discaPlugin.name } as const);
					const { settings, pages } = stored.value.value;
					const next = await ensureDiscaPages(
						things,
						thing,
						session,
						name ?? settings.name,
						await reusePages(session, pages, ctx),
						by,
						ctx,
					);
					await ensureDiscaSkills(things, session, by, ctx);
					await stored.update((draft) => {
						assertUnchanged(pages, draft.pages);
						return { ...draft, pages: next };
					}, ctx);
					return next;
				},
				importDiskPages: async ({ session, folder }, ctx) => {
					const principal = ctx.principal;
					if (principal?.kind !== "person")
						throw forbidden("disca: only an admin may import local files");
					await assertPagesSession(session, principal, ctx);
					const { settings, pages, hardRules } = stored.value.value;
					const result = await importDiskPagesFromFolder(
						things,
						thing,
						session,
						folder,
						settings.name,
						{ pages: await reusePages(session, pages, ctx), hardRules },
						{ kind: "person", person: principal.person },
						ctx,
					);
					await ensureDiscaSkills(
						things,
						session,
						{ kind: "person", person: principal.person },
						ctx,
					);
					await stored.update((draft) => {
						assertUnchanged(pages, draft.pages);
						if (draft.hardRules !== hardRules)
							throw invalid("args", "Hard Rules changed during import.");
						return {
							...draft,
							pages: result.pages,
							hardRules: result.hardRules,
							settings: {
								...draft.settings,
								files: result.pages.identity ? [] : draft.settings.files,
							},
						};
					}, ctx);
					return { imported: result.imported, skipped: result.skipped };
				},
				tune: async (patch, ctx) => {
					const principal = ctx.principal;
					if (principal?.kind === "worker") {
						if (stored.value.value.home !== principal.session)
							throw forbidden(
								"disca: this session is not where the agent lives",
							);
					} else if (principal?.kind !== "person") {
						throw forbidden(
							"disca: only the home session or an admin may tune",
						);
					}
					const next = applyTune(stored.value.value.settings, patch);
					await stored.update((draft) => ({ ...draft, settings: next }), ctx);
					await publish(ctx);
					return null;
				},
				save: async ({ settings }, ctx) => {
					check(settings);
					await stored.update((draft) => ({ ...draft, settings }), ctx);
					await publish(ctx);
					return null;
				},
				setSecret: async ({ name, value }, ctx) => {
					const secret = value.trim();
					if (
						name === "bridge" &&
						secret &&
						!/^[A-Za-z0-9_-]{32,128}$/u.test(secret)
					)
						throw invalid(
							"args",
							"The shared secret takes 32 to 128 letters, digits, - and _.",
						);
					if (name === "bot" && secret)
						await askDiscord((signal) => checkToken(secret, signal), ctx);
					await keep(name, secret, ctx);
					return null;
				},
				importEnv: async ({ path }, ctx) => {
					if (!isAbsolute(path))
						throw invalid("args", "Give the full path of the file.");
					const info = await stat(path).catch(() => undefined);
					if (!info?.isFile() || info.size > MAX_ENV_BYTES)
						throw invalid(
							"args",
							"No readable settings file there on Roam’s own machine.",
						);
					const found = readBotEnv(
						await readFile(path, "utf8"),
						stored.value.value.settings,
					);
					if (!found.read.length)
						throw invalid("args", "That file has none of the bot’s settings.");
					// An import never connects by itself: the old bot may still be running.
					const settings = {
						...found.settings,
						discord: {
							...found.settings.discord,
							enabled: stored.value.value.settings.discord.enabled,
						},
					};
					check(settings);
					for (const name of ["bot", "bridge"] as const) {
						const value = found.secrets[name];
						if (value) await keep(name, value, ctx);
					}
					await stored.update((draft) => ({ ...draft, settings }), ctx);
					await publish(ctx);
					return found.read;
				},
				moveIn: async ({ session }, ctx) => {
					await stored.update((draft) => ({ ...draft, home: session }), ctx);
					await publish(ctx);
					return null;
				},
				deliveryStorage: async ({ session, folder, prepared }, ctx) => {
					const current = stored.value.value;
					if (
						ctx.principal?.kind !== "worker" ||
						ctx.principal.session !== session ||
						current.home !== session
					)
						throw forbidden(
							"Only the home session may open Discord delivery history.",
						);
					const plan = planStorage(current.storage, session, folder);
					if (prepared && typeof current.storage === "string") {
						await stored.update((draft) => {
							if (draft.home !== session || draft.storage !== current.storage)
								throw forbidden("The bot home changed. Reconnect.");
							return { ...draft, storage: folder ? { folder } : { session } };
						}, ctx);
					}
					return plan;
				},
				credentials: async ({ session }, ctx) => {
					// Only the worker of the session the agent lives in connects the bot.
					if (
						ctx.principal?.kind !== "worker" ||
						ctx.principal.session !== session ||
						stored.value.value.home !== session
					)
						throw forbidden("disca: this session is not where the agent lives");
					const { bot, bridge } = stored.value.value;
					return {
						bot: await reveal(bot, ctx),
						bridge: await reveal(bridge, ctx),
					};
				},
			};
		},
	});
});
