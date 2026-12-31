import type { DiscordInbox } from "./inbox.ts";
import { isUncertainDiscordDelivery } from "../delivery/receipts.ts";
import { retryDiscordWrite } from "../state/state-write.ts";
import type { createTurnDelivery } from "../delivery/turn-delivery.ts";
import type { DiscordNapIdle } from "../contracts.ts";
import type { QuietThread } from "./thread-rhythm.ts";
import type { DiscordTurn } from "./turn-store.ts";

/** Rejoining a terminal outcome cannot start a retry. */
export class DiscordTerminalTurnFailure extends Error {
	readonly outcome: "failed" | "unanswered";
	readonly reason: string | undefined;
	constructor(outcome: "failed" | "unanswered", reason?: string) {
		super(`Resident turn ${outcome}.`);
		this.outcome = outcome;
		this.reason = reason === "no_model" ? "no_model" : undefined;
	}
}

type HoldReason = "terminal" | "uncertain_delivery" | "fault";
type Options = {
	inbox(): DiscordInbox;
	delivery(): ReturnType<typeof createTurnDelivery>;
	canRun(): boolean;
	stopping(): boolean;
	sessionMode: boolean;
	shouldYield(): boolean;
	onIdle(): boolean;
	onNapIdle?: ((idle: DiscordNapIdle) => Promise<boolean | void>) | undefined;
	/** After a turn and everything it sent, before anybody else's. */
	onTurnEnd?: ((turn: DiscordTurn) => Promise<void>) | undefined;
	onThreadQuiet?: ((quiet: QuietThread) => Promise<void>) | undefined;
	onPresenceChange?(): void;
	report(message: string): void;
};

/** Serialise claims, passive transcript writes, quiet timers and durable holds. */
export class DiscordAdmission {
	running: Promise<void> | undefined;
	hold: HoldReason | undefined;
	private requested = false;
	private timer: ReturnType<typeof setTimeout> | undefined;
	private readonly processingChannels = new Set<string>();
	private discovering = false;

	private readonly options: Options;

	constructor(options: Options) {
		this.options = options;
	}

	processing(channelId: string, pending: boolean) {
		if (pending) this.processingChannels.add(channelId);
		else this.processingChannels.delete(channelId);
		this.pump();
	}

	sweeping(pending: boolean) {
		this.discovering = pending;
		this.pump();
	}

	clearTimer() {
		if (this.timer) clearTimeout(this.timer);
		this.timer = undefined;
	}

	private canPump() {
		return !this.discovering && !this.hold && this.options.canRun();
	}

	private async retainHold(error: unknown) {
		if (this.options.stopping()) return;
		this.hold = isUncertainDiscordDelivery(error)
			? "uncertain_delivery"
			: "fault";
		if (error instanceof DiscordTerminalTurnFailure) {
			this.hold = "terminal";
			try {
				const inbox = this.options.inbox();
				const requestId = inbox.turns.active()?.requestId;
				if (requestId)
					await retryDiscordWrite(() =>
						inbox.turns.retainTerminalHold(requestId),
					);
			} catch {
				this.options.report(
					"Could not retain the terminal Discord hold; check local transport storage.",
				);
				return;
			}
		}
		this.options.report(
			`Discord turn held: ${error instanceof Error ? error.message : "local failure"}`,
		);
	}

	private async runNap(inbox: DiscordInbox, idle: DiscordNapIdle) {
		let entered = false;
		try {
			entered = Boolean(await this.options.onNapIdle?.(idle));
		} catch {
			if (!this.options.stopping())
				this.options.report("Private nap housekeeping failed.");
		}
		if (!this.options.stopping()) {
			await retryDiscordWrite(() => inbox.finishNap(idle.spellId, entered));
			this.options.onPresenceChange?.();
		}
	}

	/** Tidying up is the agent's own business. If it fails, the conversation goes on as it was. */
	private async tidy(work: Promise<void> | undefined) {
		try {
			await work;
		} catch {
			if (!this.options.stopping())
				this.options.report("Private housekeeping failed.");
		}
	}

	pump() {
		if (!this.canPump()) return;
		if (this.running) {
			this.requested = true;
			return;
		}
		this.clearTimer();
		this.requested = false;
		const { sessionMode } = this.options;
		this.running = Promise.resolve()
			.then(async () => {
				while (this.canPump()) {
					const inbox = this.options.inbox();
					const claim: ReturnType<DiscordInbox["claimSession"]> =
						await retryDiscordWrite(() => {
							if (!this.canPump()) return {};
							return sessionMode
								? inbox.claimSession(Date.now(), this.processingChannels)
								: { turn: inbox.claim() };
						});
					if (!this.canPump()) return;
					if (claim.turn) {
						await retryDiscordWrite(() => inbox.wakeFromNap());
						this.options.onPresenceChange?.();
						const delivery = this.options.delivery();
						try {
							if ((await delivery.run(claim.turn)) === "waitingForConnection")
								return;
						} catch (error) {
							if (
								!(error instanceof DiscordTerminalTurnFailure) ||
								error.outcome !== "unanswered" ||
								!(await delivery.miss(claim.turn, error.reason))
							)
								throw error;
							if (this.options.shouldYield()) return;
							continue;
						}
						await this.tidy(this.options.onTurnEnd?.(claim.turn));
						if (this.options.shouldYield()) return;
						continue;
					}
					const pending =
						claim.passive ?? (sessionMode ? inbox.messages.next() : undefined);
					if (pending) {
						this.options.onPresenceChange?.();
						await this.options.delivery().append(pending);
						continue;
					}
					let readyAt = claim.readyAt;
					let threadAt: number | undefined;
					if (
						readyAt === undefined &&
						this.options.onThreadQuiet &&
						!this.requested
					) {
						const rest = inbox.planThreadRest(
							Date.now(),
							this.processingChannels,
						);
						if (rest.quiet) {
							await this.tidy(this.options.onThreadQuiet(rest.quiet));
							if (this.options.stopping()) return;
							const { quiet } = rest;
							await retryDiscordWrite(() => inbox.finishThreadRest(quiet));
							continue;
						}
						threadAt = rest.readyAt;
					}
					if (
						readyAt === undefined &&
						this.options.onNapIdle &&
						!this.requested
					) {
						const nap = await retryDiscordWrite(() =>
							this.canPump() && !this.requested
								? inbox.planNap(Date.now(), this.processingChannels)
								: {},
						);
						if (!this.canPump() || this.requested) return;
						if (nap.idle) {
							await this.runNap(inbox, nap.idle);
							if (this.options.shouldYield()) return;
							continue;
						}
						readyAt = nap.readyAt;
					}
					if (threadAt !== undefined)
						readyAt = Math.min(readyAt ?? Infinity, threadAt);
					if (readyAt !== undefined) {
						this.timer = setTimeout(
							() => {
								this.timer = undefined;
								this.pump();
							},
							Math.max(1, readyAt - Date.now()),
						);
						if (claim.readyAt === undefined) this.timer.unref();
					}
					return;
				}
			})
			.catch((error: unknown) => this.retainHold(error))
			.finally(() => {
				this.running = undefined;
				// Ingress can arrive between the empty claim and cleanup.
				if (!this.options.onIdle() && this.requested) this.pump();
			});
	}
}
