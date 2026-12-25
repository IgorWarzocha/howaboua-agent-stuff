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
} from "@earendil-works/pi-roam/v1";
import {
	ServerRuntime,
	serveRequestTypes,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	AgentSettings,
	ConnectRequest,
	DiscaId,
	DiscaKind,
	DiscaSession,
} from "./contract.ts";
import { defaults, upgradeSettings } from "./defaults.ts";
import { discaPlugin } from "./plugin.ts";
import {
	allowReading,
	checkToken,
	DiscordRefusal,
	lookAround,
} from "./setup/bot-account.ts";
import { problems } from "./setup/check.ts";
import { readBotEnv } from "./setup/env.ts";

const MAX_ENV_BYTES = 64 * 1024;
const RETRY_MS = 15_000;
const DISCORD_MS = 20_000;

const Stored = discaPlugin.thingValue(DiscaKind, "agent", {
	version: 2,
	// Version 1 had no context limits, threads or side model.
	migrate: (old) => {
		const before = old as { settings: Partial<AgentSettings> };
		return {
			home: null,
			bot: "",
			bridge: "",
			...before,
			settings: upgradeSettings(before.settings),
		};
	},
	schema: obj({
		settings: AgentSettings,
		home: nullable(SessionId),
		bot: str(),
		bridge: str(),
	}),
	empty: { settings: defaults, home: null, bot: "", bridge: "" },
});

/** The sessions whose agent has to be awake. Roam starts no session by itself, so the server holds these open. */
const Awake = discaPlugin.document("awake", {
	version: 1,
	keyed: true,
	persist: true,
	schema: obj({ items: arr(obj({ thing: DiscaId, session: SessionId })) }),
	initial: () => ({ items: [] }),
	checkpointWhen: () => true,
});
const AwakeSessions = discaPlugin.local("awake-sessions", {
	version: 1,
	params: {},
	members: {
		set: method(obj({ thing: DiscaId, session: nullable(SessionId) }), nul()),
		/** Its chat was deleted for good. */
		forget: method(obj({ session: SessionId }), nul()),
	},
});

export default defineFacet((host, self) => {
	serveRequestTypes(self, [ConnectRequest]);
	host.serve(AwakeSessions, (_params, self) => {
		const documents = self.document(Awake);
		const list = documents.at("all");
		const runtime = self.registry(ServerRuntime);
		const held = new Map<SessionId, AbortController>();
		let live: Context | undefined;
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
				await new Promise<void>((done) => {
					const timer = setTimeout(done, RETRY_MS);
					signal.addEventListener(
						"abort",
						() => {
							clearTimeout(timer);
							done();
						},
						{ once: true },
					);
				});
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
			set: async ({ thing, session }, ctx) => {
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

	thingServer(host, DiscaKind, {
		values: [Stored],
		making: async ({ thing }, ctx) => {
			await Stored.start(
				thing,
				{ settings: defaults, home: null, bot: "", bridge: "" },
				ctx,
			);
		},
		deleted: async (thing, ctx) => {
			await (
				await ctx.get(AwakeSessions, {})
			).set({ thing, session: null }, ctx);
		},
		implement: ({ self, thing }) => {
			const stored = Stored.at(self, thing);
			const secrets = self.get(Secrets, {});
			const awake = self.get(AwakeSessions, {});
			type Ctx = Parameters<typeof stored.update>[1];
			const publish = async (ctx: Ctx) => {
				const { settings, home } = stored.value.value;
				await awake.set(
					{ thing, session: settings.discord.enabled ? home : null },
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
