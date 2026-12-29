import {
	ActivityType,
	Client,
	Events,
	GatewayIntentBits,
	Options,
	Partials,
} from "discord.js";
import type { DiscaConfig } from "../config.ts";
import { defaultAwakePresence, type DiscordPresence } from "../presence.ts";
import { openConnectorServer } from "../connector/server.ts";
import { runConnectorCommand } from "../connector/operations.ts";
import { DiscordInteractionStore } from "../interactions/interaction-store.ts";
import {
	handleDiscordInteraction,
	registerDiscordCommands,
} from "../interactions/interactions.ts";
import { retryDiscordWrite } from "../state/state-write.ts";
import { LiveDiscordThreads } from "../threads/thread-transport.ts";
import { cleanupOldAttachments } from "./attachments.ts";
import type { DiscordConnection } from "./connection.ts";
import { DiscordGatewayIntake, type DiscordClientHooks } from "./ingress.ts";
import {
	bindDiscordMessageTransport,
	usableEmoji,
} from "./message-transport.ts";

export function connectDiscordClient(
	config: DiscaConfig,
	hooks: DiscordClientHooks,
): DiscordConnection {
	const client = createSdkClient(config);
	const interactions = new DiscordInteractionStore();
	const lifecycle = new DiscordClientLifecycle(
		client,
		config,
		hooks,
		interactions,
	);
	return {
		...bindDiscordMessageTransport(
			client,
			config,
			hooks,
			interactions,
			() => lifecycle.connected,
			() => lifecycle.isStopped,
		),
		threads: new LiveDiscordThreads(client, config),
		serverEmoji: () => usableEmoji(client.emojis.cache.values()),
		get connected() {
			return lifecycle.connected;
		},
		start: (signal) => lifecycle.start(signal),
		startIntake: () => lifecycle.startIntake(),
		intakeChanged: () => lifecycle.intakeChanged(),
		setPresence(presence: DiscordPresence) {
			if (lifecycle.connected)
				client.user?.setPresence(toPresenceData(presence));
		},
		stop: () => lifecycle.stop(),
	};
}

class DiscordClientLifecycle {
	private readonly ingress: DiscordGatewayIntake;
	private readonly offlineShards = new Set<number>();
	private intakeStarted = false;
	private readonly interactionWork = new Set<Promise<void>>();
	private readonly startup = new AbortController();
	private startPromise: Promise<void> | undefined;
	private closing?: Promise<void>;
	private connector?: Promise<(() => Promise<void>) | undefined>;
	private commandWork: Promise<void> | undefined;
	private stopped = false;

	private readonly client: Client;
	private readonly config: DiscaConfig;
	private readonly hooks: DiscordClientHooks;
	private readonly interactions: DiscordInteractionStore;

	constructor(
		client: Client,
		config: DiscaConfig,
		hooks: DiscordClientHooks,
		interactions: DiscordInteractionStore,
	) {
		this.client = client;
		this.config = config;
		this.hooks = hooks;
		this.interactions = interactions;
		this.ingress = new DiscordGatewayIntake(
			client,
			config,
			hooks,
			() => this.connected,
			() => this.stopped,
		);
	}

	get isStopped() {
		return this.stopped;
	}

	get connected(): boolean {
		return (
			!this.stopped && this.offlineShards.size === 0 && this.client.isReady()
		);
	}

	startIntake(): void {
		this.intakeStarted = true;
		this.ingress.setOnline(this.connected);
		if (this.config.connector && !this.connector) {
			this.connector = openConnectorServer(
				this.config.connector,
				() => this.connected && this.intakeStarted,
				(op) => runConnectorCommand(this.client, this.config, op),
				(message) => this.report(message, "error"),
			).catch(() => {
				this.report(
					"Could not open the shared connection’s port. Discord intake is still running.",
					"error",
				);
				return undefined;
			});
		}
	}

	intakeChanged(): void {
		this.ingress.intakeChanged();
	}

	async start(signal?: AbortSignal): Promise<void> {
		if (this.stopped) throw new Error("Discord runtime has been stopped.");
		if (this.startPromise) return await this.startPromise;
		this.startPromise = this.startClient(signal);
		return await this.startPromise;
	}

	stop(): Promise<void> {
		return (this.closing ??= this.stopClient());
	}

	private async stopClient(): Promise<void> {
		this.stopped = true;
		this.startup.abort();
		this.client.removeAllListeners();
		try {
			const closeConnector = await this.connector;
			await closeConnector?.();
			await this.ingress.stop();
			await Promise.all(this.interactionWork);
			await this.commandWork;
		} finally {
			try {
				this.interactions.close();
			} finally {
				await this.client.destroy();
			}
		}
	}

	private async startClient(parent?: AbortSignal): Promise<void> {
		const signal = AbortSignal.any([
			this.startup.signal,
			AbortSignal.timeout(30_000),
			...(parent ? [parent] : []),
		]);
		signal.throwIfAborted();
		const ready = new Promise<void>((resolve, reject) => {
			const abort = () =>
				reject(new Error("Discord startup was cancelled or timed out."));
			signal.addEventListener("abort", abort, { once: true });
			this.client.once(Events.ClientReady, (client) => {
				void Promise.resolve()
					.then(async () => {
						signal.throwIfAborted();
						// Both listeners and the first durable cutover must be installed before the
						// SDK drains its deferred Gateway packets.
						const catchUp = this.ingress.bind();
						this.bindConnectionEvents();
						await catchUp.prepare(signal);
						signal.throwIfAborted();
						cleanupOldAttachments(this.config);
						this.commandWork = registerDiscordCommands(
							client,
							this.config.name,
						).catch(() => {
							this.report("Discord command registration failed.", "warning");
						});
						resolve();
					})
					.catch(reject)
					.finally(() => {
						signal.removeEventListener("abort", abort);
						this.client.off(Events.Error, reject);
					});
			});
			this.client.once(Events.Error, reject);
		});
		try {
			await Promise.race([
				this.client.login(this.config.token).then(() => ready),
				ready,
			]);
		} catch (error) {
			await this.stop();
			throw error;
		}
	}

	private bindConnectionEvents(): void {
		const disconnected = (id: number) => {
			this.offlineShards.add(id);
			this.ingress.setOnline(false);
		};
		const reconnected = (id: number) => {
			if (
				!this.offlineShards.delete(id) ||
				!this.connected ||
				!this.intakeStarted
			)
				return;
			this.ingress.setOnline(true);
			this.hooks.reconnected();
		};
		this.client.on(Events.ShardReconnecting, disconnected);
		this.client.on(Events.ShardDisconnect, (_event, id) => disconnected(id));
		this.client.on(Events.ShardResume, reconnected);
		this.client.on(Events.ShardReady, reconnected);
		this.client.on(Events.GuildAvailable, () => {
			if (this.intakeStarted && this.connected) this.ingress.setOnline(true);
		});
		this.client.on(Events.InteractionCreate, (interaction) => {
			if (this.stopped) return;
			// Do not let an attachment download already in progress consume Discord's interaction deadline.
			const handling = handleDiscordInteraction(interaction, {
				config: this.config,
				store: this.interactions,
				chatEnabled: () => this.connected && this.hooks.chatEnabled(),
				managedThreadParent: this.hooks.managedThreadParent,
				observe: (event) => {
					if (!this.stopped) this.hooks.observeActivity(event);
				},
				enqueue: async (turn) =>
					await retryDiscordWrite(() => {
						if (!this.connected || !this.hooks.chatEnabled()) return false;
						const result = this.hooks.enqueue(turn);
						return result === "accepted" || result === "duplicate";
					}),
				describeStatus: this.hooks.describeStatus,
			})
				.catch(() => this.report("Discord interaction failed.", "error"))
				.finally(() => this.interactionWork.delete(handling));
			this.interactionWork.add(handling);
		});
		this.client.on(Events.Error, () =>
			this.report("Discord gateway reported an error.", "error"),
		);
	}

	private report(message: string, level: "info" | "warning" | "error"): void {
		if (!this.stopped || level === "error") this.hooks.report(message, level);
	}
}

function createSdkClient(config: DiscaConfig): Client {
	const intents = [
		GatewayIntentBits.Guilds,
		GatewayIntentBits.GuildMessages,
		GatewayIntentBits.DirectMessages,
		GatewayIntentBits.MessageContent,
		GatewayIntentBits.GuildMessageTyping,
		GatewayIntentBits.DirectMessageTyping,
		GatewayIntentBits.GuildMessageReactions,
		GatewayIntentBits.DirectMessageReactions,
	];
	return new Client({
		intents,
		rest: { retries: 0 },
		// Routing metadata stays in the SDK; message history does not live in each idle thread.
		makeCache: Options.cacheWithLimits({
			...Options.DefaultMakeCacheSettings,
			MessageManager: 0,
		}),
		partials: [
			Partials.Channel,
			Partials.Message,
			Partials.Reaction,
			Partials.User,
		],
		presence: toPresenceData(defaultAwakePresence(config)),
	});
}

function toPresenceData(presence: DiscordPresence) {
	return {
		status: presence.status,
		activities: [{ name: presence.text, type: ActivityType[presence.type] }],
	};
}
