import { once } from "node:events";
import type { DatabaseSync } from "node:sqlite";
import {
	Client,
	Events,
	GatewayIntentBits,
	Options,
	Partials,
	type Interaction,
} from "discord.js";
import { installListener } from "./bot.ts";
import { CallbackStore } from "./callbacks.ts";
import { commandDefinitions, handleCommand } from "./commands.ts";
import { buildConnectors } from "./connectors/catalog.ts";
import { dotActivation } from "./connectors/dot.ts";
import { DirectMessages } from "./direct.ts";
import { DiscordRooms } from "./discord-rooms.ts";
import { DiscordSink } from "./discord-sink.ts";
import { DMAccess } from "./dm-access.ts";
import { dmCommands, handleDmCommand } from "./dm-commands.ts";
import { withDurable } from "./durable.ts";
import { listen, publicRoutes, type CloseServer } from "./http-api.ts";
import { RateLimiter } from "./rate-limit.ts";
import { Registry } from "./registry.ts";
import { CallbackService } from "./replies.ts";
import { RoomPostStore } from "./room-posts.ts";
import { RoomService } from "./rooms.ts";
import type { Settings } from "./settings.ts";
import { discordWakeWords } from "./wake-words.ts";

// Construction is offline. Only start() logs in, syncs commands and binds listeners.
export function createBridge(settings: Settings, db: DatabaseSync) {
	const registry = new Registry(db);
	const callbacks = new CallbackStore(db);
	const connectors = buildConnectors(settings);
	const wakeWords = discordWakeWords(registry, connectors, settings);
	const access =
		settings.dotBridge || settings.dmGrants.size ? new DMAccess(db) : null;
	const intents = [
		GatewayIntentBits.Guilds,
		GatewayIntentBits.GuildMessages,
		GatewayIntentBits.MessageContent,
	];
	if (access) intents.push(GatewayIntentBits.DirectMessages);
	const client = new Client({
		intents,
		partials: access ? [Partials.Channel] : [],
		rest: { retries: 0 },
		allowedMentions: { parse: [], repliedUser: false },
		makeCache: Options.cacheWithLimits({
			...Options.DefaultMakeCacheSettings,
			MessageManager: 200,
		}),
	});
	client.on(Events.Error, () => console.error("Discord client error."));

	const posts = new RoomPostStore(db);
	const direct = access
		? new DirectMessages(
				client,
				registry,
				connectors,
				settings,
				access,
				callbacks,
				posts,
			)
		: null;
	const limiter = new RateLimiter(
		settings.rateLimitMax,
		settings.rateLimitWindowSeconds * 1000,
	);
	const drain = installListener(client, {
		matchWakeWords: wakeWords.match,
		settings,
		registry,
		limiter,
		connectors,
		callbacks,
		direct,
	});
	const commands = [
		...commandDefinitions(connectors),
		...(access ? dmCommands : []),
	];
	const pending = new Set<Promise<void>>();
	async function command(interaction: Interaction) {
		if (!interaction.isChatInputCommand()) return;
		if (access && (await handleDmCommand(interaction, access))) return;
		await handleCommand(interaction, registry, connectors);
	}
	function onInteraction(interaction: Interaction) {
		const task = command(interaction).catch(() =>
			console.error("Discord command failed."),
		);
		pending.add(task);
		void task.then(() => pending.delete(task));
	}
	client.on(Events.InteractionCreate, onInteraction);

	const { poster, roomSink } = withDurable(
		settings.durableBridge,
		new DiscordRooms(client),
		new DiscordSink(client),
	);
	const replies = settings.callbackBaseUrl
		? new CallbackService({
				store: callbacks,
				poster,
				limiter: new RateLimiter(
					settings.callbackRateLimitMax,
					settings.callbackRateLimitWindowSeconds * 1000,
				),
				textLimit: settings.callbackTextLimit,
				allowsAgentPost: settings.allowsAgentPost,
				authorizeDm: direct?.authorizeCallback,
			})
		: null;

	const rooms = settings.roomGrants.length
		? new RoomService(
				settings.roomGrants,
				roomSink,
				posts,
				settings.allowsAgentPost,
			)
		: null;
	const servers: CloseServer[] = [];

	async function start() {
		await client.login(settings.discordToken);
		if (!client.isReady()) await once(client, Events.ClientReady);
		if (!client.application) throw new Error("Missing Discord application.");
		if (settings.discordGuildId)
			await client.application.commands.set(commands, settings.discordGuildId);
		else await client.application.commands.set(commands);
		console.info(
			"Discord commands synced:",
			commands.map((c) => c.name).join(", "),
		);
		const dot = settings.dotBridge;
		if (dot)
			servers.push(
				await listen(
					"127.0.0.1",
					dot.activationPort,
					dotActivation(registry, dot, async (path, id, fields) => {
						if (path === "/wake_words") return wakeWords.paired(id, fields);
						if (!direct) throw new Error("Dot direct messages unavailable");
						return direct.paired(path, id, fields);
					}),
				),
			);
		if (rooms || replies || settings.wakeWordGrants.size) {
			const routes = publicRoutes(
				replies,
				rooms,
				settings.dmGrants.size ? direct?.operator : undefined,
				settings.wakeWordGrants.size ? wakeWords.operator : undefined,
			);
			servers.push(await listen(settings.httpHost, settings.httpPort, routes));
		}
		console.info("Discord bridge ready.");
	}

	async function stop() {
		client.off(Events.InteractionCreate, onInteraction);
		await Promise.allSettled([
			drain(),
			...pending,
			...servers.map((close) => close()),
		]);
		await client.destroy();
	}
	return { start, stop };
}
