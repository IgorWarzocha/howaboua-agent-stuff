import {
	ChannelType,
	Events,
	MessageType,
	type Client,
	type Message,
	type PartialMessage,
} from "discord.js";
import type { DiscaConfig } from "../config.ts";
import type {
	DiscordInboundTurn,
	DiscordPendingMessageEdit,
} from "../contracts.ts";
import { discordPolicyChannelId, discordSurfaceAllowed } from "../policy.ts";
import type { DiscordReaction } from "../inbox/reactions.ts";
import { retryDiscordWrite } from "../state/state-write.ts";
import type { FindManagedThreadParent } from "../threads/managed-threads.ts";
import type { DiscordActivityEvent } from "./activity.ts";
import { DiscordCatchUp, type DiscordCatchUpState } from "./catch-up.ts";
import {
	adoptablePublicThreadParent,
	allowedDiscordMessageSurface,
	createDiscordMessageHandler,
	isEligibleDiscordSender,
	prepareDiscordMessageEdit,
	type DiscordMessageIntakeOptions,
} from "./inbound.ts";
import {
	discordHistoryCutoff,
	DiscordMessageHistory,
} from "./message-history.ts";
import { listenForReactions } from "./reactions.ts";

type IntakeResult = "accepted" | "duplicate" | "full" | "paused";

export interface DiscordClientHooks {
	sessionMessages: boolean;
	managedThreadParent?: FindManagedThreadParent | undefined;
	managedThreadIds(): Iterable<string>;
	waitForThreadBinding?(): Promise<void>;
	adoptThread?:
		| ((
				parentId: string,
				threadId: string,
				triggerMessageId: string,
		  ) => Promise<boolean>)
		| undefined;
	readonly catchUp: DiscordCatchUpState;
	intakeOpen(): boolean;
	chatEnabled(): boolean;
	observeActivity(event: DiscordActivityEvent): void;
	heard(channelId: string, timestamp: number): void;
	processing(channelId: string, pending: boolean): void;
	sweeping(pending: boolean): void;
	reconnected(): void;
	enqueue(turn: DiscordInboundTurn, bookmark?: string): IntakeResult;
	enqueueCatchUp(turn: DiscordInboundTurn): Exclude<IntakeResult, "full">;
	updatePending(messageId: string, edit: DiscordPendingMessageEdit): boolean;
	withdrawPending(messageId: string): boolean;
	removePending(messageId: string): boolean;
	reacted(reaction: DiscordReaction): void;
	unreacted(messageId: string, emoji?: string, userId?: string): void;
	describeStatus(): string;
	report(message: string, level: "info" | "warning" | "error"): void;
}

/** Order creates, edits, deletes and replay in a single lane per channel. */
export class DiscordGatewayIntake {
	private readonly history: DiscordMessageHistory;
	private catchUp?: DiscordCatchUp;
	private readonly channelWork = new Map<string, Promise<void>>();
	private readonly pendingIntake = new Map<string, number>();
	private readonly startupCutoff = discordHistoryCutoff();

	private readonly client: Client;
	private readonly config: DiscaConfig;
	private readonly hooks: DiscordClientHooks;
	private readonly connected: () => boolean;
	private readonly stopped: () => boolean;

	constructor(
		client: Client,
		config: DiscaConfig,
		hooks: DiscordClientHooks,
		connected: () => boolean,
		stopped: () => boolean,
	) {
		this.client = client;
		this.config = config;
		this.hooks = hooks;
		this.connected = connected;
		this.stopped = stopped;
		this.history = new DiscordMessageHistory(
			client,
			config,
			hooks.managedThreadParent,
		);
	}

	setOnline(online: boolean): void {
		this.catchUp?.setOnline(online);
	}

	intakeChanged(): void {
		this.catchUp?.intakeChanged();
	}

	async stop(): Promise<void> {
		await this.catchUp?.stop();
		await Promise.all(this.channelWork.values());
	}

	bind(): DiscordCatchUp {
		const botId = this.client.user?.id;
		if (!botId) throw new Error("Discord connected without a bot user.");
		const options = this.messageIntakeOptions(botId, false);
		const handleWithoutBookmark = createDiscordMessageHandler(options);
		const handleAndBookmark = createDiscordMessageHandler(
			this.messageIntakeOptions(botId, true),
		);
		const handleLive = async (
			coordinator: DiscordCatchUp,
			message: Message,
			advanceBookmark: boolean,
			forceDirected = false,
		) => {
			const id = message.channelId;
			try {
				if (coordinator.deferLiveIfNeeded(message)) return;
				const result = await (
					advanceBookmark ? handleAndBookmark : handleWithoutBookmark
				)(message, true, forceDirected);
				if (result === "full" && advanceBookmark)
					coordinator.retryLiveLater(message);
				else if (
					result === "paused" ||
					!coordinator.acceptsLive(id, message.id)
				)
					coordinator.deferLiveIfNeeded(message);
				else if (advanceBookmark && result === "skipped")
					await retryDiscordWrite(() => {
						if (coordinator.acceptsLive(id, message.id))
							this.hooks.catchUp.advanceBookmark(id, message.id);
						else coordinator.deferLiveIfNeeded(message);
					});
			} catch (error) {
				if (advanceBookmark) coordinator.retryLiveLater(message);
				throw error;
			}
		};
		const catchUp = new DiscordCatchUp(
			this.history,
			{
				state: this.hooks.catchUp,
				intakeOpen: () => !this.stopped() && this.hooks.intakeOpen(),
				threadIds: this.hooks.managedThreadIds,
				waitForIngress: (id) => this.channelWork.get(id),
				replay: (message, signal, page) =>
					this.inChannelOrder(message.channelId, async () => {
						signal.throwIfAborted();
						const turn = await handleAndBookmark.prepareCatchUp(
							catchUp.latestVersion(message),
							signal,
							page,
						);
						return await retryDiscordWrite(() => {
							signal.throwIfAborted();
							if (!this.hooks.intakeOpen() || !this.connected()) return false;
							if (turn) return this.hooks.enqueueCatchUp(turn) !== "paused";
							this.hooks.catchUp.advanceBookmark(message.channelId, message.id);
							return true;
						});
					}),
				live: (message, advanceBookmark) => {
					const id = message.channelId;
					this.changePendingIntakeCount(id, 1);
					this.run("message", id, async () => {
						try {
							await handleLive(catchUp, message, advanceBookmark);
						} finally {
							this.changePendingIntakeCount(id, -1);
						}
					});
				},
				processing: (id, pending) =>
					this.changePendingIntakeCount(id, pending ? 1 : -1),
				sweeping: this.hooks.sweeping,
				report: (message) => this.report(message, "warning"),
			},
			this.startupCutoff,
		);
		this.catchUp = catchUp;
		listenForReactions(this.client, {
			config: this.config,
			botId,
			managedThreadParent: this.hooks.managedThreadParent,
			open: () => !this.stopped() && this.hooks.intakeOpen(),
			inOrder: (id, work) => this.run("reaction", id, work),
			add: (reaction) => retryDiscordWrite(() => this.hooks.reacted(reaction)),
			remove: (...which) =>
				retryDiscordWrite(() => this.hooks.unreacted(...which)),
		});
		this.listenForChannelEvents(
			options,
			catchUp,
			(message, advanceBookmark, forceDirected) =>
				handleLive(catchUp, message, advanceBookmark, forceDirected),
			(message, parentId) =>
				handleAndBookmark.shouldAdoptThread(message, parentId),
		);
		return catchUp;
	}

	private listenForChannelEvents(
		options: DiscordMessageIntakeOptions,
		catchUp: DiscordCatchUp,
		handleLive: (
			message: Message,
			advanceBookmark: boolean,
			forceDirected?: boolean,
		) => Promise<void>,
		shouldAdoptThread: (
			message: Message,
			parentId: string,
		) => Promise<{ adopt: boolean; forceDirected: boolean }>,
	): void {
		this.client.on(Events.MessageCreate, (message) => {
			const id = message.channelId;
			if (
				this.stopped() ||
				message.type === MessageType.ThreadStarterMessage ||
				!this.hooks.intakeOpen()
			)
				return;
			if (!isEligibleDiscordSender(message, options)) return;
			const pendingBinding =
				message.channel.type === ChannelType.PublicThread &&
				options.managedThreadParent?.(id) === null
					? this.hooks.waitForThreadBinding?.()
					: undefined;
			const allowed = allowedDiscordMessageSurface(message, options);
			const adoptParent =
				!pendingBinding && !allowed && this.hooks.adoptThread
					? adoptablePublicThreadParent(message, options)
					: undefined;
			if (!pendingBinding && !allowed && !adoptParent) return;
			// Quiet timing observes activity at ingress, not after older files finish downloading.
			const tracksQuiet = !message.author.bot || this.hooks.sessionMessages;
			if (!pendingBinding && !adoptParent && tracksQuiet) this.heard(id);
			this.changePendingIntakeCount(id, 1);
			this.run("message ingress", id, async () => {
				try {
					await pendingBinding;
					let forceDirected = false;
					if (adoptParent && !allowedDiscordMessageSurface(message, options)) {
						const decision = await shouldAdoptThread(message, adoptParent);
						if (this.stopped() || !decision.adopt) return;
						const adopted = await this.hooks.adoptThread?.(
							adoptParent,
							id,
							message.id,
						);
						if (!adopted || this.stopped()) return;
						forceDirected = decision.forceDirected;
					}
					if (
						this.stopped() ||
						((pendingBinding || adoptParent) &&
							!allowedDiscordMessageSurface(message, options))
					)
						return;
					if ((pendingBinding || adoptParent) && tracksQuiet) this.heard(id);
					let advanceBookmark: boolean | undefined;
					try {
						advanceBookmark = await catchUp.prepareLiveMessage(message);
					} catch (error) {
						catchUp.retryLiveLater(message);
						throw error;
					}
					// Keep live normalization in the same lane as its create, ahead of edits/deletes
					// that the Gateway dispatched afterward.
					if (advanceBookmark !== undefined)
						await handleLive(message, advanceBookmark, forceDirected);
				} finally {
					this.changePendingIntakeCount(id, -1);
				}
			});
		});
		this.client.on(Events.TypingStart, (typing) => {
			if (
				!this.hooks.sessionMessages ||
				typing.user.bot ||
				!options.chatEnabled()
			)
				return;
			if (
				this.config.allowedUserIds.size > 0 &&
				!this.config.allowedUserIds.has(typing.user.id)
			)
				return;
			const policyChannelId = discordPolicyChannelId(
				this.config,
				typing.channel,
				options.managedThreadParent,
			);
			if (
				policyChannelId &&
				discordSurfaceAllowed(
					this.config,
					policyChannelId,
					!typing.guild,
					typing.user.id,
				)
			) {
				this.heard(typing.channel.id);
			}
		});
		this.client.on(Events.ChannelCreate, (channel) => {
			if (channel.isThread() || !this.history.canFollow(channel)) return;
			const cutoff = discordHistoryCutoff();
			this.run("channel enrollment", channel.id, async () => {
				if (!this.stopped()) await catchUp.firstSeen(channel.id, cutoff);
			});
		});
		this.client.on(Events.ChannelUpdate, (_old, channel) => {
			if (this.history.canFollow(channel))
				catchUp.permissionsChanged(channel.id);
		});
		this.client.on(Events.MessageUpdate, (_old, message) => {
			this.run("message update", message.channelId, () =>
				this.applyMessageEdit(message, options),
			);
		});
		this.client.on(Events.MessageDelete, (message) => {
			const policyId = discordPolicyChannelId(
				this.config,
				message.channel,
				options.managedThreadParent,
			);
			if (
				message.type === MessageType.ThreadStarterMessage ||
				message.id === message.channelId ||
				!policyId ||
				!discordSurfaceAllowed(this.config, policyId, !message.guild)
			)
				return;
			this.run("message delete", message.channelId, async () => {
				if (this.stopped()) return;
				if (
					await retryDiscordWrite(
						() => !this.stopped() && this.hooks.removePending(message.id),
					)
				) {
					this.report("Removed a deleted pending Discord message.", "info");
				}
			});
		});
	}

	private messageIntakeOptions(
		botId: string,
		advanceBookmark: boolean,
	): DiscordMessageIntakeOptions {
		return {
			config: this.config,
			botId,
			sessionMessages: this.hooks.sessionMessages,
			managedThreadParent: this.hooks.managedThreadParent,
			chatEnabled: () => this.connected() && this.hooks.chatEnabled(),
			observe: (event) => {
				if (!this.stopped()) this.hooks.observeActivity(event);
			},
			enqueue: (turn) =>
				retryDiscordWrite(() =>
					!this.connected() ||
					!this.catchUp?.acceptsLive(turn.channelId, turn.sourceMessageId)
						? "paused"
						: this.hooks.enqueue(
								turn,
								advanceBookmark ? turn.sourceMessageId : undefined,
							),
				),
			report: (message, level) => this.report(message, level),
		};
	}

	private async applyMessageEdit(
		update: Message | PartialMessage,
		options: DiscordMessageIntakeOptions,
	): Promise<void> {
		const message = update.partial ? await update.fetch() : update;
		if (this.stopped()) return;
		this.catchUp?.edited(message);
		const edit = await prepareDiscordMessageEdit(message, options);
		if (this.stopped() || !edit) return;
		const revised = await retryDiscordWrite(
			() =>
				!this.stopped() &&
				(edit.kind === "withdraw"
					? this.hooks.withdrawPending(message.id)
					: this.hooks.updatePending(message.id, edit)),
		);
		if (revised) {
			this.report("Updated a pending Discord message after its edit.", "info");
		}
	}

	private heard(channelId: string): void {
		try {
			this.hooks.heard(channelId, Date.now());
		} catch {
			this.report("Could not retain Discord channel activity.", "error");
		}
	}

	private changePendingIntakeCount(channelId: string, delta: 1 | -1): void {
		const previous = this.pendingIntake.get(channelId) ?? 0;
		const next = previous + delta;
		if (next > 0) this.pendingIntake.set(channelId, next);
		else this.pendingIntake.delete(channelId);
		if (previous > 0 !== next > 0) this.hooks.processing(channelId, next > 0);
	}

	private run(
		name: string,
		channelId: string,
		operation: () => Promise<void>,
	): void {
		if (this.stopped()) return;
		void this.inChannelOrder(channelId, operation).catch((error: unknown) => {
			this.report(
				`Discord ${name} failed: ${error instanceof Error ? error.message : String(error)}`,
				"error",
			);
		});
	}

	private inChannelOrder<T>(
		channelId: string,
		operation: () => Promise<T>,
	): Promise<T> {
		const work = (this.channelWork.get(channelId) ?? Promise.resolve()).then(
			operation,
		);
		const settled = work
			.then(
				() => {},
				() => {},
			)
			.finally(() => {
				if (this.channelWork.get(channelId) === settled)
					this.channelWork.delete(channelId);
			});
		this.channelWork.set(channelId, settled);
		return work;
	}

	private report(message: string, level: "info" | "warning" | "error"): void {
		if (!this.stopped() || level === "error") this.hooks.report(message, level);
	}
}
