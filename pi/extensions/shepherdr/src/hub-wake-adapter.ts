import { NON_CONTINUABLE_STOP_REASONS } from "@howaboua/agent-comms-core";
import type { ExternalHarness } from "./agy-board.js";
import { emptyAgyPrompt } from "./agy-ready.js";
import {
	checkProcessState,
	type ProcessIdentity,
	type TerminalBackend,
} from "./backend.js";

const DEFAULT_WAKE_KICKOFF = "Process the pending Agent Comms update.";
const DEFAULT_WAKE_COOLDOWN_MS = 1_500;
const POST_STOP_NOT_EMPTY_RETRY_DELAYS_MS = [150, 350, 750, 1_500] as const;

const EMPTY_CLAUDE_PROMPT_RE =
	/\n─+\n❯[ \u00a0]*\n─+\n(?:(?![^\n]*esc to interrupt)[^\n]*\n){0,4}(?:[ \t]*⏵⏵ auto mode on(?: \(shift\+tab to cycle\)(?: · ← for[^\n]*)?)?|(?![^\n]*esc to interrupt)[^\n]*(?:shift\+tab to cycle\)|\? for shortcuts))\s*$/;

function isIdleComposer(harness: ExternalHarness, screen: string): boolean {
	return harness === "agy"
		? emptyAgyPrompt(screen.trimEnd())
		: EMPTY_CLAUDE_PROMPT_RE.test(screen);
}

function workerGenerationKey(params: {
	hostId: string;
	backendKind: TerminalBackend["kind"];
	terminalId: string;
	pid: number;
	createdMs?: number;
}): string {
	const processGen =
		params.createdMs === undefined
			? `${params.pid}:`
			: `${params.pid}:${params.createdMs}`;
	return `${params.hostId}\0${params.backendKind}\0${params.terminalId}\0${processGen}`;
}

function targetKey(target: WakeTarget): string {
	return workerGenerationKey({
		hostId: target.hostId,
		backendKind: target.backend.kind,
		terminalId: target.terminalId,
		pid: target.identity.pid,
		...(target.identity.createdMs !== undefined
			? { createdMs: target.identity.createdMs }
			: {}),
	});
}

function raceWithSignal<T>(
	promise: Promise<T>,
	signal?: AbortSignal,
	onAborted?: () => void,
): Promise<T> {
	if (!signal) return promise;
	if (signal.aborted) {
		onAborted?.();
		return Promise.reject(
			signal.reason instanceof Error
				? signal.reason
				: new Error("Wake aborted"),
		);
	}
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => {
			onAborted?.();
			reject(
				signal.reason instanceof Error
					? signal.reason
					: new Error("Wake aborted"),
			);
		};
		signal.addEventListener("abort", onAbort, { once: true });
		promise.then(
			(value) => {
				signal.removeEventListener("abort", onAbort);
				resolve(value);
			},
			(error: unknown) => {
				signal.removeEventListener("abort", onAbort);
				reject(error);
			},
		);
	});
}

export interface WakeTarget {
	workerId?: string;
	hostId: string;
	backend: TerminalBackend;
	terminalId: string;
	harness: ExternalHarness;
	identity: ProcessIdentity;
	sessionHint?: string;
	kickoff?: string;
	hasPendingWork: (signal?: AbortSignal) => boolean | Promise<boolean>;
	beforeWake?: () => void;
	onWorkerExited?: (target: WakeTarget) => void | Promise<void>;
}

export type WakeOutcome =
	| { status: "wake_sent" }
	| { status: "no_pending_work" }
	| { status: "not_empty_composer" }
	| { status: "process_exited" }
	| { status: "process_unknown" }
	| { status: "cooldown" }
	| { status: "busy" }
	| { status: "cancelled"; reason: string };

export interface HubWakeEvent {
	kind:
		| "worker_inbox_enqueued"
		| "task_created"
		| "worker_stopped"
		| "board_invalidation";
	worker_id?: string;
	board_id?: string;
	payload?: Record<string, unknown>;
}

interface QueuedBatch {
	target: WakeTarget;
	scheduleCooldownRetry: boolean;
	notEmptyRetryDelays?: readonly number[];
	activeWaiters: number;
	promise: Promise<WakeOutcome>;
	resolve: (value: WakeOutcome) => void;
	reject: (error: unknown) => void;
}

interface GenerationSlot {
	running: boolean;
	retired: boolean;
	queued: QueuedBatch | undefined;
	retryTimer: ReturnType<typeof setTimeout> | undefined;
	notEmptyRetryAttempt: number;
	lastWakeSentAt: number;
}

/**
 * Pi-owned terminal Wake Adapter.
 * Serializes wake attempts per worker generation (host_id, backend, terminal_id, process_gen)
 * and verifies pending work, live PID/generation, and an empty composer before sending input.
 */
export class HubWakeAdapter {
	private readonly cooldownMs: number;
	private readonly now: () => number;
	private readonly slots = new Map<string, GenerationSlot>();
	private readonly tracked = new Map<
		string,
		{ target: WakeTarget; boardId?: string; key: string }
	>();
	private disposed = false;

	constructor(options: { cooldownMs?: number; now?: () => number } = {}) {
		this.cooldownMs = Math.max(
			0,
			options.cooldownMs ?? DEFAULT_WAKE_COOLDOWN_MS,
		);
		this.now = options.now ?? (() => Date.now());
	}

	track(workerId: string, target: WakeTarget, boardId?: string): void {
		if (this.disposed) return;
		const existing = this.tracked.get(workerId);
		const normalized: WakeTarget = { ...target, workerId };
		const key = targetKey(normalized);
		if (existing && existing.key !== key) {
			this.retireSlot(existing.key);
		}
		this.tracked.set(workerId, {
			target: normalized,
			...(boardId ? { boardId } : {}),
			key,
		});
	}

	untrack(workerId: string): void {
		const existing = this.tracked.get(workerId);
		if (!existing) return;
		this.tracked.delete(workerId);
		this.retireSlot(existing.key);
	}

	dispose(): void {
		this.disposed = true;
		for (const slot of this.slots.values()) {
			slot.retired = true;
			if (slot.retryTimer) {
				clearTimeout(slot.retryTimer);
				slot.retryTimer = undefined;
			}
		}
		this.slots.clear();
		this.tracked.clear();
	}

	/**
	 * React to lightweight Hub SSE invalidations by waking matching tracked workers.
	 * Skips terminal wake when AGY Stop already continued in-process or stopped abnormally.
	 */
	async handleHubEvent(
		event: HubWakeEvent,
		signal?: AbortSignal,
	): Promise<Array<{ workerId: string; outcome: WakeOutcome }>> {
		if (this.disposed) return [];
		if (event.kind === "board_invalidation") {
			const targets = [...this.tracked.entries()].filter(
				([, entry]) =>
					entry.boardId !== undefined &&
					(event.board_id === undefined || entry.boardId === event.board_id),
			);
			return Promise.all(
				targets.map(async ([workerId, entry]) => ({
					workerId,
					outcome: await this.wake(entry.target, signal, {
						scheduleCooldownRetry: true,
					}),
				})),
			);
		}
		if (!event.worker_id) return [];
		const entry = this.tracked.get(event.worker_id);
		if (!entry) return [];
		if (event.kind === "worker_stopped") {
			const payload = event.payload ?? {};
			if (payload["should_continue"] === true) return [];
			const reason = payload["termination_reason"];
			if (
				typeof reason === "string" &&
				NON_CONTINUABLE_STOP_REASONS.has(reason)
			)
				return [];
		}
		const outcome = await this.wake(entry.target, signal, {
			scheduleCooldownRetry: true,
			...(event.kind === "worker_stopped"
				? { notEmptyRetryDelays: POST_STOP_NOT_EMPTY_RETRY_DELAYS_MS }
				: {}),
		});
		return [{ workerId: event.worker_id, outcome }];
	}

	wake(
		target: WakeTarget,
		signal?: AbortSignal,
		options: {
			waitIfBusy?: boolean;
			scheduleCooldownRetry?: boolean;
			notEmptyRetryDelays?: readonly number[];
			_isRetryAttempt?: boolean;
		} = {},
	): Promise<WakeOutcome> {
		if (this.disposed) {
			return Promise.resolve({
				status: "cancelled",
				reason: "Wake adapter disposed",
			});
		}
		if (signal?.aborted) {
			return Promise.reject(
				signal.reason instanceof Error
					? signal.reason
					: new Error("Wake aborted"),
			);
		}
		const key = targetKey(target);
		let slot = this.slots.get(key);
		if (!slot) {
			slot = {
				running: false,
				retired: false,
				queued: undefined,
				retryTimer: undefined,
				notEmptyRetryAttempt: 0,
				lastWakeSentAt: 0,
			};
			this.slots.set(key, slot);
		} else if (!slot.running && slot.retired) {
			slot.retired = false;
		}

		// Reset retry attempt budget on any fresh external wake call.
		if (!options._isRetryAttempt) {
			slot.notEmptyRetryAttempt = 0;
		}

		const scheduleCooldownRetry = options.scheduleCooldownRetry === true;
		const notEmptyRetryDelays = options.notEmptyRetryDelays;

		if (slot.running) {
			if (options.waitIfBusy === false) {
				return Promise.resolve({ status: "busy" });
			}
			// Coalesce concurrent waiters into one follow-up run without letting
			// one waiter's AbortSignal cancel other waiters' execution.
			let batch = slot.queued;
			if (!batch) {
				let resolve!: (value: WakeOutcome) => void;
				let reject!: (error: unknown) => void;
				const promise = new Promise<WakeOutcome>((res, rej) => {
					resolve = res;
					reject = rej;
				});
				void promise.catch(() => undefined);
				batch = {
					target,
					scheduleCooldownRetry,
					...(notEmptyRetryDelays ? { notEmptyRetryDelays } : {}),
					activeWaiters: 0,
					promise,
					resolve,
					reject,
				};
				slot.queued = batch;
			} else {
				batch.target = target;
				batch.scheduleCooldownRetry =
					batch.scheduleCooldownRetry || scheduleCooldownRetry;
				if (notEmptyRetryDelays && !batch.notEmptyRetryDelays)
					batch.notEmptyRetryDelays = notEmptyRetryDelays;
			}
			batch.activeWaiters += 1;
			const attachedBatch = batch;
			return raceWithSignal(attachedBatch.promise, signal, () => {
				attachedBatch.activeWaiters = Math.max(
					0,
					attachedBatch.activeWaiters - 1,
				);
			});
		}

		slot.running = true;
		let resolveFirst!: (value: WakeOutcome) => void;
		let rejectFirst!: (error: unknown) => void;
		const firstPromise = new Promise<WakeOutcome>((res, rej) => {
			resolveFirst = res;
			rejectFirst = rej;
		});
		void firstPromise.catch(() => undefined);
		void this.drainSlot(
			key,
			slot,
			target,
			scheduleCooldownRetry,
			notEmptyRetryDelays,
			resolveFirst,
			rejectFirst,
			signal,
		);
		return raceWithSignal(firstPromise, signal);
	}

	private retireSlot(key: string): void {
		const slot = this.slots.get(key);
		if (!slot) return;
		slot.retired = true;
		if (slot.retryTimer) {
			clearTimeout(slot.retryTimer);
			slot.retryTimer = undefined;
		}
		slot.notEmptyRetryAttempt = 0;
		slot.lastWakeSentAt = 0;
		if (!slot.running && !slot.queued) {
			this.slots.delete(key);
		}
	}

	private scheduleRetry(
		key: string,
		slot: GenerationSlot,
		target: WakeTarget,
		remainingMs: number,
		notEmptyRetryDelays?: readonly number[],
	): void {
		if (this.disposed || slot.retired || slot.retryTimer || remainingMs <= 0)
			return;
		slot.retryTimer = setTimeout(() => {
			slot.retryTimer = undefined;
			if (this.disposed || slot.retired) return;
			const trackedTarget = target.workerId
				? this.tracked.get(target.workerId)?.target
				: undefined;
			const current = trackedTarget ?? target;
			if (targetKey(current) !== key) return;
			void this.wake(current, undefined, {
				scheduleCooldownRetry: true,
				...(notEmptyRetryDelays ? { notEmptyRetryDelays } : {}),
				_isRetryAttempt: true,
			}).catch(() => undefined);
		}, remainingMs);
		slot.retryTimer.unref();
	}

	private async drainSlot(
		key: string,
		slot: GenerationSlot,
		initialTarget: WakeTarget,
		initialRetry: boolean,
		initialNotEmptyDelays: readonly number[] | undefined,
		resolveFirst: (value: WakeOutcome) => void,
		rejectFirst: (error: unknown) => void,
		initialSignal?: AbortSignal,
	): Promise<void> {
		try {
			// Settle Caller 1 immediately when its own attempt finishes so later
			// coalesced waiters cannot head-of-line block or falsely reject Caller 1.
			try {
				const outcome = await this.attemptWake(
					key,
					slot,
					initialTarget,
					initialRetry,
					initialNotEmptyDelays,
					initialSignal,
				);
				resolveFirst(outcome);
			} catch (error) {
				rejectFirst(error);
			}

			// Drain any coalesced follow-up inside the same serialized section
			// (eliminates any microtask gap where a concurrent wake could slip in).
			while (slot.queued) {
				const batch = slot.queued;
				slot.queued = undefined;
				if (batch.activeWaiters <= 0) {
					batch.resolve({
						status: "cancelled",
						reason: "All queued wake callers aborted",
					});
					continue;
				}
				try {
					const outcome = await this.attemptWake(
						key,
						slot,
						batch.target,
						batch.scheduleCooldownRetry,
						batch.notEmptyRetryDelays,
						undefined,
					);
					batch.resolve(outcome);
				} catch (error) {
					batch.reject(error);
				}
			}
		} finally {
			slot.running = false;
			if (
				!slot.queued &&
				!slot.retryTimer &&
				(slot.retired || this.cooldownMs === 0 || slot.lastWakeSentAt === 0)
			) {
				if (this.slots.get(key) === slot) this.slots.delete(key);
			}
		}
	}

	private async attemptWake(
		key: string,
		slot: GenerationSlot,
		target: WakeTarget,
		scheduleCooldownRetry: boolean,
		notEmptyRetryDelays: readonly number[] | undefined,
		signal?: AbortSignal,
	): Promise<WakeOutcome> {
		if (this.disposed || slot.retired) {
			return { status: "cancelled", reason: "Wake target retired" };
		}
		if (this.cooldownMs > 0 && slot.lastWakeSentAt > 0) {
			const elapsed = this.now() - slot.lastWakeSentAt;
			if (elapsed < this.cooldownMs) {
				if (scheduleCooldownRetry && (await target.hasPendingWork(signal))) {
					this.scheduleRetry(
						key,
						slot,
						target,
						this.cooldownMs - elapsed,
						notEmptyRetryDelays,
					);
				}
				return { status: "cooldown" };
			}
		}

		if (!(await target.hasPendingWork(signal))) {
			slot.notEmptyRetryAttempt = 0;
			return { status: "no_pending_work" };
		}

		const procState = await checkProcessState(
			target.backend,
			target.terminalId,
			target.identity,
			signal,
			target.hostId === "local" ? undefined : target.hostId,
		);
		if (this.disposed || slot.retired) {
			return { status: "cancelled", reason: "Wake target retired" };
		}
		if (procState === "exited") {
			slot.retired = true;
			if (slot.retryTimer) {
				clearTimeout(slot.retryTimer);
				slot.retryTimer = undefined;
			}
			slot.lastWakeSentAt = 0;
			await target.onWorkerExited?.(target);
			return { status: "process_exited" };
		}
		if (procState !== "live") {
			return { status: "process_unknown" };
		}

		const { text: screen } = await target.backend.readTerminal(
			target.terminalId,
			0,
			signal,
			target.sessionHint,
		);
		if (!isIdleComposer(target.harness, screen)) {
			// Bounded post-Stop redraw retry so synchronous Stop hooks finishing
			// ~50-500ms after /api/hub/stop-peek still wake the idle composer.
			if (
				notEmptyRetryDelays &&
				slot.notEmptyRetryAttempt < notEmptyRetryDelays.length
			) {
				const delayMs = notEmptyRetryDelays[slot.notEmptyRetryAttempt]!;
				slot.notEmptyRetryAttempt += 1;
				this.scheduleRetry(key, slot, target, delayMs, notEmptyRetryDelays);
			}
			return { status: "not_empty_composer" };
		}

		// Recheck retirement, pending work, and caller guard immediately before sending terminal input.
		if (this.disposed || slot.retired) {
			return { status: "cancelled", reason: "Wake target retired" };
		}
		if (target.beforeWake) {
			try {
				target.beforeWake();
			} catch (error) {
				return {
					status: "cancelled",
					reason: error instanceof Error ? error.message : String(error),
				};
			}
		}

		await target.backend.sendTerminalInput(
			target.terminalId,
			{ kind: "line", text: target.kickoff ?? DEFAULT_WAKE_KICKOFF },
			signal,
			target.sessionHint,
		);
		slot.notEmptyRetryAttempt = 0;
		if (this.cooldownMs > 0 && !this.disposed && !slot.retired) {
			slot.lastWakeSentAt = this.now();
		}
		return { status: "wake_sent" };
	}
}
