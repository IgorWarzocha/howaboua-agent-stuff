import type { ConversationId } from "@earendil-works/pi-roam/v1/worker";
import type { JsonObject } from "./contracts.ts";
import type { DiscordClientHooks } from "./gateway/ingress.ts";
import {
	DiscordGateway,
	type DiscordConnection,
} from "./gateway/connection.ts";
import type { DiscaConfig } from "./config.ts";
import type { DiscordNapIdle, DiscordSessionMessage } from "./contracts.ts";
import {
	NAPPING_PRESENCE,
	resolveAwakePresence,
	updateSavedPresence,
	type DiscordPresenceUpdate,
} from "./presence.ts";
import { createGatewayIntakeHooks } from "./gateway/resident-intake.ts";
import { bindResidentTools } from "./tools/resident-tools.ts";
import { DiscordInbox, type RestartWakeTarget } from "./inbox/inbox.ts";
import type { QuietThread } from "./inbox/thread-rhythm.ts";
import type { DiscordTurn } from "./inbox/turn-store.ts";
import { DiscordOutput } from "./delivery/output-delivery.ts";
import { parseDiscordOutput } from "./delivery/output.ts";
import { DiscordReceipts } from "./delivery/receipts.ts";
import { DiscordAdmission } from "./inbox/admission.ts";
import { DiscordProgress } from "./delivery/progress.ts";
import type { DiscordOpsReporter } from "./tools/ops-report.ts";
import {
	DiscordManagedThreads,
	type DiscordManagedThread,
} from "./threads/managed-threads.ts";
import { discordHistoryCutoff } from "./gateway/message-history.ts";
import { retryDiscordWrite } from "./state/state-write.ts";
import { createTurnDelivery } from "./delivery/turn-delivery.ts";

export interface DiscordResidentOptions {
	main: ConversationId;
	config: DiscaConfig;
	residentPath: string;
	/** Append one event without starting the model. Repeated ids must be idempotent. */
	onMessage?(
		message: DiscordSessionMessage,
		signal: AbortSignal,
	): Promise<void>;
	/** Bind a new thread once, before the gateway routes chat to it. */
	onThreadCreated?(
		thread: DiscordManagedThread,
		signal: AbortSignal,
	): Promise<void>;
	onThreadNotes?(threadId: string, signal: AbortSignal): Promise<JsonObject>;
	/** Inspect an existing continue receipt without starting generation. */
	unansweredReason?(
		turn: DiscordTurn,
		signal: AbortSignal,
	): Promise<string | undefined>;
	/** Return completed assistant text (empty is deliberate silence); throw for failure. */
	onTurn(
		turn: DiscordTurn,
		signal: AbortSignal,
	): Promise<string | { text: string; entryId: string | number }>;
	/** Private root housekeeping. Return true when a nap was accepted so Discord shows napping status. */
	onNapIdle?(
		idle: DiscordNapIdle,
		signal: AbortSignal,
	): Promise<boolean | void>;
	onTurnEnd?(turn: DiscordTurn, signal: AbortSignal): Promise<void>;
	/** Threads with a train of thought of their own, tidied up after their own quiet. */
	threads?: {
		quietMs: number;
		onQuiet(quiet: QuietThread, signal: AbortSignal): Promise<void>;
	};
	/** Resume already-bound work at the first online boundary, before any new turn is handed off. */
	onReady?(): void;
	restartService?(): Promise<void>;
	onError?(message: string): void;
	opsReport?: DiscordOpsReporter;
	connect?(config: DiscaConfig, hooks: DiscordClientHooks): DiscordConnection;
}

export class DiscordResident {
	private state:
		| {
				inbox: DiscordInbox;
				receipts: DiscordReceipts;
				output: DiscordOutput;
				progress: DiscordProgress;
				threads: DiscordManagedThreads;
				delivery: ReturnType<typeof createTurnDelivery>;
		  }
		| undefined;
	private readonly lifetime = new AbortController();
	private readonly gateway: DiscordGateway;
	private readonly admission: DiscordAdmission;
	private workshop = false;
	private quiescing = false;
	private reconnectScheduled = false;
	private restartScheduled = false;
	private restartWake: RestartWakeTarget | undefined;
	private error: string | undefined;
	private closing: Promise<void> | undefined;
	private lastPresenceKey: string | undefined;
	readonly agent: ReturnType<typeof bindResidentTools>;

	private readonly options: DiscordResidentOptions;

	constructor(options: DiscordResidentOptions) {
		this.options = options;
		const onNapIdle = options.onMessage && options.onNapIdle;
		this.admission = new DiscordAdmission({
			inbox: () => this.inbox,
			delivery: () => this.transport.delivery,
			canRun: () =>
				this.gateway.acceptingTurns &&
				!this.quiescing &&
				!this.workshop &&
				!this.inbox.paused &&
				this.gateway.connected,
			stopping: () => this.quiescing || this.lifetime.signal.aborted,
			sessionMode: Boolean(options.onMessage),
			shouldYield: () => this.reconnectScheduled || this.restartScheduled,
			onIdle: () => this.afterPump(),
			onNapIdle: onNapIdle && ((idle) => onNapIdle(idle, this.lifetime.signal)),
			onTurnEnd: (turn) =>
				options.onTurnEnd?.(turn, this.lifetime.signal) ?? Promise.resolve(),
			onThreadQuiet:
				options.threads &&
				((quiet) => options.threads!.onQuiet(quiet, this.lifetime.signal)),
			onPresenceChange: () => this.syncPresence(),
			report: (error) => this.report(error),
		});
		this.gateway = new DiscordGateway({
			config: options.config,
			signal: this.lifetime.signal,
			connect: options.connect,
			hooks: () => this.gatewayHooks(),
			recover: (connection) => this.recoverGateway(connection),
			beforeReplace: () => this.drainDelivery(),
			ready: () => options.onReady?.(),
			intakeStarted: () => {
				this.syncPresence(true);
				this.admission.pump();
			},
			report: (error) => this.report(error),
		});
		// Composition can register the extension before the host acquires its resident lock.
		this.agent = bindResidentTools({
			main: options.main,
			followUpReady: () =>
				!this.quiescing &&
				!this.admission.hold &&
				!this.inbox.paused &&
				this.gateway.connected,
			config: options.config,
			signal: this.lifetime.signal,
			opsReport: options.opsReport,
			transport: () => this.state,
			workshop: () => this.workshop,
			accepting: () => this.gateway.acceptingTurns,
			foreground: () =>
				Boolean(
					this.admission.running &&
					this.gateway.acceptingTurns &&
					!this.quiescing &&
					!this.workshop &&
					!this.admission.hold,
				),
			online: () => this.gateway.connected,
			threadPort: () =>
				options.onThreadCreated ? this.gateway.sender().threads : undefined,
			serverEmoji: () => this.gateway.sender().serverEmoji?.() ?? [],
			setPaused: (pause, authorize) => this.changeIntake(pause, authorize),
			scheduleReconnect: () => {
				this.reconnectScheduled = true;
			},
			scheduleRestart: () => {
				if (!options.restartService)
					throw new Error("Restart is unavailable here.");
				this.restartWake = this.state?.inbox.turns.activeTrigger();
				this.restartScheduled = true;
			},
			status: () => {
				const state = this.status();
				return {
					connection: state.connection,
					intakePaused: state.intakePaused || state.quiescing,
					queued: state.queued,
					active: Boolean(state.activeRequestId),
					held: state.held,
					holdReason: state.holdReason ?? null,
					reconnectScheduled: state.reconnectScheduled,
					restartScheduled: state.restartScheduled,
					uncertainSends: state.uncertainSends,
				};
			},
			updatePresence: (input) => this.updatePresence(input),
		});
	}

	private get transport() {
		if (!this.state) throw new Error("Discord has not started.");
		return this.state;
	}

	private get inbox(): DiscordInbox {
		return this.transport.inbox;
	}

	private openState(): NonNullable<DiscordResident["state"]> {
		if (this.state) return this.state;
		const { config } = this.options;
		const inbox = new DiscordInbox(config, this.options.residentPath);
		try {
			if (this.options.onMessage) inbox.enableSessionMessages();
			const receipts = new DiscordReceipts(inbox.db);
			const output = new DiscordOutput(
				config,
				inbox,
				receipts,
				() => this.gateway.sender(),
				(error) => this.report(error),
			);
			const progress = new DiscordProgress(
				inbox.db,
				() => this.gateway.sender(),
				(error) => this.report(error),
			);
			const threads = new DiscordManagedThreads(
				inbox,
				config,
				async (thread, signal) => {
					if (!this.options.onThreadCreated)
						throw new Error("Discord thread binding is unavailable.");
					await this.options.onThreadCreated(thread, signal);
				},
				this.options.onThreadNotes,
				(error) => this.report(error),
			);
			if (this.options.onMessage && this.options.onNapIdle)
				inbox.enableNap(
					// A thread without a mind of its own is part of the main conversation, so it keeps the agent awake.
					(channelId) =>
						!this.options.threads || threads.parentOf(channelId) === undefined,
				);
			if (this.options.threads)
				inbox.enableThreadRest(this.options.threads.quietMs);
			const terminal = inbox.turns.terminalHold();
			if (
				terminal !== undefined &&
				terminal === inbox.turns.active()?.requestId
			) {
				this.admission.hold = "terminal";
				this.report("Discord turn held after a terminal resident failure.");
			}
			const delivery = createTurnDelivery({
				onMessage: this.options.onMessage,
				onTurn: this.options.onTurn,
				inbox,
				receipts,
				output,
				progress,
				signal: this.lifetime.signal,
				connected: () => this.gateway.connected,
			});
			return (this.state = {
				inbox,
				receipts,
				output,
				progress,
				threads,
				delivery,
			});
		} catch (error) {
			inbox.close();
			throw error;
		}
	}

	start() {
		return this.gateway.start();
	}

	reconnect(): Promise<void> {
		this.assertOpen();
		if (this.quiescing)
			return Promise.reject(new Error("Discord resident is shutting down."));
		if (this.gateway.reconnecting) return this.gateway.reconnecting;
		if (this.admission.running) {
			this.reconnectScheduled = true;
			return Promise.resolve();
		}
		return this.replaceConnection();
	}

	private replaceConnection() {
		this.reconnectScheduled = false;
		return this.gateway.reconnect();
	}

	async pause(): Promise<void> {
		await this.changeIntake(true);
	}

	/** Stop new chat admissions and claims without persisting a pause or disconnecting in-flight sends. */
	quiesce(): void {
		this.quiescing = true;
		this.gateway.intakeChanged();
		this.admission.clearTimer();
	}

	/** Keep a terminal turn local without changing the saved intake pause or any held delivery. */
	runPrivateTurn<T>(run: () => Promise<T>): Promise<T> {
		return this.runWorkshop(run);
	}

	private async runWorkshop<T>(run: () => Promise<T>): Promise<T> {
		this.assertOpen();
		if (this.quiescing) throw new Error("Discord resident is shutting down.");
		if (this.workshop) throw new Error("A private turn is already running.");
		if (this.admission.running)
			throw new Error(
				"A Discord turn is still being handled. Try again when it settles.",
			);
		this.workshop = true;
		try {
			return await run();
		} finally {
			this.workshop = false;
			if (!this.afterPump()) this.admission.pump();
		}
	}

	async resume(): Promise<void> {
		await this.changeIntake(false);
	}

	private async changeIntake(
		pause: boolean,
		authorize?: () => void,
	): Promise<void> {
		const changed = await retryDiscordWrite(() => {
			this.assertOpen();
			authorize?.();
			if (this.inbox.paused === pause) return false;
			if (pause) this.inbox.setPaused(true);
			else this.inbox.resumeIntake(discordHistoryCutoff());
			return true;
		});
		if (changed) {
			this.gateway.intakeChanged();
			this.syncPresence();
		}
		if (pause) {
			this.admission.clearTimer();
			return;
		}
		if (this.admission.hold === "terminal") return;
		this.admission.hold = undefined;
		this.admission.pump();
	}

	/** Host-only reconciliation after checking Discord. Never repeats the acknowledged attempt. */
	async acknowledgeUncertainDelivery(key: string): Promise<boolean> {
		return await retryDiscordWrite(() => {
			this.assertOpen();
			if (this.admission.running)
				throw new Error(
					"Wait for the Discord turn to be held before acknowledging a send.",
				);
			return this.state?.receipts.acknowledge(key) ?? false;
		});
	}

	/** Bind an operator-identified opener only after Discord verifies its receipt bytes. */
	reconcileThreadOpener(threadId: string, openerId: string) {
		this.assertOpen();
		if (
			this.admission.running ||
			this.quiescing ||
			this.workshop ||
			!this.gateway.acceptingTurns ||
			!this.state ||
			!this.options.onThreadCreated
		) {
			throw new Error(
				"Wait for the online Discord resident to become idle before reconciling a thread.",
			);
		}
		if (![threadId, openerId].every((id) => /^[1-9][0-9]{0,19}$/u.test(id))) {
			throw new Error("Supply a Discord thread ID and opener message ID.");
		}
		const port = this.gateway.sender().threads;
		if (!port) throw new Error("Discord thread reconciliation is unavailable.");
		return this.state.threads.reconcileOpener(
			port,
			threadId,
			openerId,
			this.lifetime.signal,
		);
	}

	/** Host-only: keep the failure record and advance the queue without retrying the model or its tools. */
	async discardHeldTurn(requestId: string): Promise<void> {
		await retryDiscordWrite(() => {
			this.assertOpen();
			if (
				this.admission.running ||
				!this.state ||
				this.admission.hold !== "terminal"
			) {
				throw new Error("No terminal Discord turn is held for discard.");
			}
			this.state.receipts.assertNoUnresolvedSend(requestId);
			this.state.inbox.discardTerminal(requestId);
		});
		this.admission.hold = undefined;
		this.reconnectScheduled = false;
		this.error = undefined;
		this.admission.pump();
	}

	status() {
		const state = !this.closing ? this.state : undefined;
		const active = state?.inbox.turns.active();
		return {
			connection: this.gateway.status,
			intakePaused: state?.inbox.paused ?? true,
			quiescing: this.quiescing,
			queued: state?.inbox.queued ?? 0,
			missed: state?.inbox.missed ?? { total: 0, directed: 0, unavailable: 0 },
			activeRequestId: active?.requestId,
			error: this.error,
			uncertainSends: state?.receipts.uncertain() ?? 0,
			uncertainThreads: state?.threads.uncertain() ?? 0,
			held: this.admission.hold !== undefined,
			holdReason: this.admission.hold,
			lastDiscardedRequestId: state?.inbox.turns.lastDiscardedRequestId,
			reconnectScheduled: this.reconnectScheduled,
			restartScheduled: this.restartScheduled,
			napping: state?.inbox.isNapping() ?? false,
		};
	}

	/** Sends whose outcome nobody confirmed. Discord has to be checked before each is acknowledged. */
	uncertainKeys(): string[] {
		return (!this.closing && this.state?.receipts.uncertainKeys()) || [];
	}

	/** Host-owned model instructions, available only for the exact native Discord wake. */
	wakeContext(requestId: string): string | undefined {
		const active = this.state?.inbox.turns.active();
		return active?.sessionWake && active.requestId === requestId
			? active.prompt
			: undefined;
	}

	async flushIntermediate(
		input: { requestId: string; entryId: string | number; text: string },
		signal?: AbortSignal,
	): Promise<void> {
		const state = this.state;
		if (
			!state ||
			!this.gateway.acceptingTurns ||
			this.workshop ||
			this.lifetime.signal.aborted ||
			state.inbox.turns.active()?.requestId !== input.requestId
		)
			return;
		await state.delivery.intermediate(input, signal);
	}

	/** An opt-in host route for a public-capable workshop, not for private checkpoint seeding. */
	async flushWorkshop(
		entryId: string | number,
		text: string,
		signal?: AbortSignal,
	): Promise<void> {
		const blocks = parseDiscordOutput(text);
		if (blocks.length === 0) return;
		const state = this.state;
		if (
			!state ||
			!this.gateway.acceptingTurns ||
			this.workshop ||
			state.inbox.turns.active()
		)
			throw new Error("No idle Discord workshop route.");
		await state.output.flushWorkshop(
			String(entryId),
			blocks,
			signal
				? AbortSignal.any([this.lifetime.signal, signal])
				: this.lifetime.signal,
		);
	}

	stop(): Promise<void> {
		if (this.closing) return this.closing;
		this.quiesce();
		this.lifetime.abort();
		this.closing = this.gateway
			.stop(async () => {
				await this.admission.running;
				await this.drainDelivery();
			})
			.finally(() => {
				this.state?.inbox.close();
				this.state = undefined;
			});
		return this.closing;
	}

	private async drainDelivery() {
		await this.state?.output.drain();
		await this.state?.threads.drain();
	}

	private assertOpen(): void {
		if (this.lifetime.signal.aborted)
			throw new Error("Discord resident has stopped.");
	}

	private async gatewayHooks(): Promise<DiscordClientHooks> {
		const { inbox, threads } = await retryDiscordWrite(() => {
			this.assertOpen();
			return this.openState();
		});
		return createGatewayIntakeHooks({
			inbox,
			threads,
			admission: this.admission,
			sessionMessages: Boolean(this.options.onMessage),
			observing: () => !this.quiescing && !this.lifetime.signal.aborted,
			accepting: () => this.gateway.acceptingTurns,
			adoptThread: this.options.onThreadCreated
				? async (parentId, threadId, triggerMessageId) => {
						const port = this.gateway.sender().threads;
						if (!port) return false;
						return await threads.adopt(
							port,
							parentId,
							threadId,
							triggerMessageId,
							this.lifetime.signal,
						);
					}
				: undefined,
			name: this.options.config.name,
			onReconnected: () => this.syncPresence(true),
			onPresenceChange: () => this.syncPresence(),
			report: (error) => this.report(error),
		});
	}

	private async updatePresence(input: DiscordPresenceUpdate) {
		const result = await retryDiscordWrite(() => {
			this.assertOpen();
			const inbox = this.inbox;
			const presence = updateSavedPresence(
				inbox.db,
				this.options.config,
				input,
			);
			return { ...presence, napping: inbox.isNapping() };
		});
		this.syncPresence();
		return result;
	}

	private syncPresence(force = false): void {
		const state = this.state;
		if (!state || !this.gateway.connected) return;
		const presence = state.inbox.isNapping()
			? NAPPING_PRESENCE
			: resolveAwakePresence(state.inbox.db, this.options.config);
		const key = `${presence.status}:${presence.type}:${presence.text}`;
		if (!force && key === this.lastPresenceKey) return;
		this.lastPresenceKey = key;
		this.gateway.setPresence(presence);
	}

	private async recoverGateway(connection: DiscordConnection) {
		const { inbox, threads, progress } = this.transport;
		if (connection.threads && this.options.onThreadCreated) {
			await threads.recover(connection.threads, this.lifetime.signal);
		}
		await progress.cleanKnown();
		// Older versions stopped the entire pump on a settled non-answer. Read, never re-admit.
		const held =
			this.admission.hold === "terminal" ? inbox.turns.active() : undefined;
		if (
			held?.sessionWake &&
			this.options.unansweredReason &&
			inbox.turns.terminalHold() === held.requestId
		) {
			const reason = await this.options
				.unansweredReason(held, this.lifetime.signal)
				.catch(() => undefined);
			if (
				reason !== undefined &&
				this.admission.hold === "terminal" &&
				(await this.transport.delivery.miss(held, reason))
			) {
				this.admission.hold = undefined;
				this.error = undefined;
			}
		}
		await retryDiscordWrite(() => {
			this.assertOpen();
			inbox.markGatewayStarted();
			inbox.consumeRestartWake(Boolean(this.options.onMessage));
		});
	}

	private afterPump(): boolean {
		if (
			this.restartScheduled &&
			!this.quiescing &&
			!this.inbox.turns.active()
		) {
			this.restartScheduled = false;
			const wake = this.restartWake;
			this.restartWake = undefined;
			const restart = this.options.restartService;
			if (restart) {
				void (async () => {
					if (wake)
						await retryDiscordWrite(() => this.inbox.saveRestartWake(wake));
					await restart();
				})().catch(async (error: unknown) => {
					if (wake)
						await retryDiscordWrite(() => this.inbox.clearRestartWake()).catch(
							() => {},
						);
					this.report(
						`Scheduled restart failed: ${error instanceof Error ? error.message : "local failure"}`,
					);
				});
				return true;
			}
		}
		if (
			this.reconnectScheduled &&
			!this.quiescing &&
			!this.inbox.turns.active()
		) {
			void this.replaceConnection().catch(() =>
				this.report("Scheduled Discord reconnect failed."),
			);
			return true;
		}
		return false;
	}

	private redact(message: string): string {
		return this.options.config.token
			? message.replaceAll(this.options.config.token, "[redacted]")
			: message;
	}

	private report(message: string): void {
		this.error = this.redact(message);
		try {
			this.options.onError?.(this.error);
		} catch {
			/* Status observers do not own transport state. */
		}
	}
}
