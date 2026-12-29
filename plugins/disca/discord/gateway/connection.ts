import { connectDiscordClient } from "./client.ts";
import type { DiscordClientHooks } from "./ingress.ts";
import type { DiscaConfig } from "../config.ts";
import type { DiscordPresence } from "../presence.ts";
import type { DiscordSender } from "../delivery/output-delivery.ts";
import type { ProgressConnection } from "../delivery/progress.ts";
import type { DiscordThreadTransport } from "../threads/thread-transport.ts";
import type { ServerEmoji } from "../server-emoji.ts";

export interface DiscordConnection extends DiscordSender, ProgressConnection {
	readonly threads?: DiscordThreadTransport;
	serverEmoji?(): ServerEmoji[];
	readonly connected: boolean;
	start(signal?: AbortSignal): Promise<void>;
	startIntake?(): void;
	intakeChanged?(): void;
	setPresence?(presence: DiscordPresence): void;
	stop(): Promise<void>;
}

type Options = {
	config: DiscaConfig;
	signal: AbortSignal;
	hooks(): Promise<DiscordClientHooks>;
	recover(connection: DiscordConnection): Promise<void>;
	beforeReplace(): Promise<void>;
	ready(): void;
	intakeStarted(): void;
	report(message: string): void;
	connect?:
		| ((config: DiscaConfig, hooks: DiscordClientHooks) => DiscordConnection)
		| undefined;
};

/** One gateway connection, with serialised open, replacement and shutdown. */
export class DiscordGateway {
	private connection: DiscordConnection | undefined;
	private transition = Promise.resolve();
	private phase: "stopped" | "connecting" | "online" | "failed" = "stopped";
	private accepting = false;
	reconnecting: Promise<void> | undefined;

	private readonly options: Options;

	constructor(options: Options) {
		this.options = options;
	}

	get connected() {
		return this.connection?.connected === true;
	}
	get acceptingTurns() {
		return this.accepting;
	}
	get status() {
		return this.phase === "online" && !this.connected
			? "reconnecting"
			: this.phase;
	}

	sender() {
		const connection = this.connection;
		if (!connection?.connected) throw new Error("Discord is not connected.");
		return connection;
	}

	intakeChanged() {
		this.connection?.intakeChanged?.();
	}

	setPresence(presence: DiscordPresence) {
		if (this.connected) this.connection?.setPresence?.(presence);
	}

	private serialise(run: () => Promise<void>) {
		this.options.signal.throwIfAborted();
		const next = this.transition.then(run);
		this.transition = next.catch(() => {});
		return next;
	}

	start() {
		return this.serialise(async () => {
			if (!this.connected) await this.open();
		});
	}

	reconnect() {
		if (this.reconnecting) return this.reconnecting;
		this.accepting = false;
		this.phase = "connecting";
		this.reconnecting = this.serialise(async () => {
			await this.options.beforeReplace();
			await this.connection?.stop();
			this.connection = undefined;
			await this.open();
		}).finally(() => {
			this.reconnecting = undefined;
		});
		return this.reconnecting;
	}

	stop(join: () => Promise<void>) {
		this.accepting = false;
		return this.transition.then(async () => {
			try {
				await join();
			} finally {
				try {
					await this.connection?.stop();
				} finally {
					this.connection = undefined;
					this.phase = "stopped";
				}
			}
		});
	}

	private async open() {
		const { signal, config, report } = this.options;
		signal.throwIfAborted();
		this.phase = "connecting";
		try {
			const hooks = await this.options.hooks();
			const connection =
				this.options.connect?.(config, hooks) ??
				connectDiscordClient(config, hooks);
			this.connection = connection;
			await connection.start(signal);
			signal.throwIfAborted();
			await this.options.recover(connection);
			signal.throwIfAborted();
			this.phase = "online";
			this.accepting = true;
			this.options.ready();
			connection.startIntake?.();
			this.options.intakeStarted();
		} catch (error) {
			this.accepting = false;
			this.phase = "failed";
			const connection = this.connection;
			this.connection = undefined;
			await connection
				?.stop()
				.catch(() =>
					report("Could not fully stop the failed Discord connection."),
				);
			const details =
				error instanceof Error ? error.message : "No Discord error detail.";
			report(
				`Could not start Discord. Check token, intents and network. ${details}`,
			);
			throw new Error(
				"Could not start Discord. Check local status for details.",
			);
		}
	}
}
