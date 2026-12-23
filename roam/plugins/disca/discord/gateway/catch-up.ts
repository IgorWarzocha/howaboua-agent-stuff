import type { Message } from "discord.js";
import type { DiscordInbox } from "../inbox/inbox.ts";
import { retryDiscordWrite } from "../state/state-write.ts";
import {
	compareDiscordIds,
	discordHistoryCutoff,
	isUnavailableDiscordHistory,
	type DiscordMessageHistory,
} from "./message-history.ts";

export type DiscordCatchUpState = Pick<
	DiscordInbox,
	| "bookmark"
	| "bookmarks"
	| "baseline"
	| "advanceBookmark"
	| "followedSurfaces"
	| "catchUpFloor"
	| "finishCatchUp"
	| "beginCatchUpDiscovery"
	| "enrollCatchUpSurfaces"
>;

interface DiscordCatchUpHooks {
	state: DiscordCatchUpState;
	intakeOpen(): boolean;
	threadIds(): Iterable<string>;
	waitForIngress(channelId: string): Promise<void> | undefined;
	replay(
		message: Message,
		signal: AbortSignal,
		page: ReadonlyMap<string, Message>,
	): Promise<boolean>;
	live(message: Message, advanceBookmark: boolean): void;
	processing(channelId: string, pending: boolean): void;
	sweeping(pending: boolean): void;
	report(message: string): void;
}

const RETRY_MS = 5_000;

/** Owns the handoff between a fixed REST range and Gateway creates. */
export class DiscordCatchUp {
	private readonly buffered = new Map<string, Map<string, Message>>();
	private readonly edits = new Map<string, Map<string, Message>>();
	private readonly channelsCatchingUp = new Set<string>();
	private readonly unreadable = new Set<string>();
	private online = false;
	private sweep = true;
	private channelsEnrolled = false;
	private work: Promise<void> | undefined;
	private abort: AbortController | undefined;
	private retry: ReturnType<typeof setTimeout> | undefined;

	private readonly history: DiscordMessageHistory;
	private readonly hooks: DiscordCatchUpHooks;
	private readonly initialBaseline: string;

	constructor(
		history: DiscordMessageHistory,
		hooks: DiscordCatchUpHooks,
		initialBaseline = discordHistoryCutoff(),
	) {
		this.initialBaseline = initialBaseline;
		this.history = history;
		this.hooks = hooks;
	}

	async prepare(signal: AbortSignal): Promise<void> {
		const discoveryCutoff = await retryDiscordWrite(() => {
			signal.throwIfAborted();
			return this.hooks.state.beginCatchUpDiscovery(this.initialBaseline);
		});
		this.channelsEnrolled = discoveryCutoff === undefined;
	}

	async firstSeen(channelId: string, cutoff: string): Promise<void> {
		await retryDiscordWrite(() => this.hooks.state.baseline(channelId, cutoff));
	}

	permissionsChanged(channelId: string): void {
		if (
			!this.online ||
			!this.hooks.intakeOpen() ||
			!this.unreadable.has(channelId)
		)
			return;
		this.setChannelCatchingUp(channelId, true);
		this.scheduleRetry();
	}

	setOnline(online: boolean): void {
		this.online = online;
		this.sweep = true;
		this.abort?.abort();
		this.clearRetry();
		this.hooks.sweeping(online && this.hooks.intakeOpen());
		if (online) this.startCatchUp();
	}

	intakeChanged(): void {
		if (this.hooks.intakeOpen()) {
			this.setOnline(this.online);
			return;
		}
		this.abort?.abort();
		this.clearRetry();
		this.buffered.clear();
		this.edits.clear();
		for (const id of this.channelsCatchingUp)
			this.setChannelCatchingUp(id, false);
		this.hooks.sweeping(false);
	}

	async prepareLiveMessage(message: Message): Promise<boolean | undefined> {
		if (!this.hooks.intakeOpen() || !this.afterResumeCutoff(message)) return;
		if (!this.hooks.state.bookmark(message.channelId)) {
			// Persist the first live observation before any async attachment or reply lookup.
			await retryDiscordWrite(() => {
				if (!this.hooks.intakeOpen() || !this.afterResumeCutoff(message))
					return;
				const discoveryCutoff = this.channelsEnrolled
					? undefined
					: this.hooks.state.beginCatchUpDiscovery(this.initialBaseline);
				this.hooks.state.baseline(
					message.channelId,
					discoveryCutoff ?? (BigInt(message.id) - 1n).toString(),
				);
			});
		}
		if (!this.deferLiveIfNeeded(message))
			return !this.unreadable.has(message.channelId);
	}

	edited(message: Message): void {
		const id = message.channelId;
		if (!this.channelsCatchingUp.has(id) && !this.buffered.has(id)) return;
		let pending = this.edits.get(id);
		if (!pending) this.edits.set(id, (pending = new Map()));
		pending.set(message.id, message);
	}

	latestVersion(message: Message): Message {
		const update = this.edits.get(message.channelId)?.get(message.id);
		return update &&
			(update.editedTimestamp ?? 0) >= (message.editedTimestamp ?? 0)
			? update
			: message;
	}

	/** A create already in the serialized ingress lane may be overtaken by a fence. */
	deferLiveIfNeeded(message: Message): boolean {
		if (!this.hooks.intakeOpen() || !this.afterResumeCutoff(message))
			return true;
		if (
			!this.online ||
			this.sweep ||
			this.channelsCatchingUp.has(message.channelId)
		) {
			let pending = this.buffered.get(message.channelId);
			if (!pending) this.buffered.set(message.channelId, (pending = new Map()));
			pending.set(message.id, message);
			return true;
		}
		return false;
	}

	retryLiveLater(message: Message): void {
		if (!this.hooks.intakeOpen()) return;
		this.setChannelCatchingUp(message.channelId, true);
		this.deferLiveIfNeeded(message);
		this.scheduleRetry();
	}

	acceptsLive(channelId: string, messageId: string): boolean {
		const floor = this.hooks.state.catchUpFloor();
		return (
			this.online &&
			this.hooks.intakeOpen() &&
			!this.sweep &&
			!this.channelsCatchingUp.has(channelId) &&
			(!floor || compareDiscordIds(messageId, floor) > 0)
		);
	}

	async stop(): Promise<void> {
		this.setOnline(false);
		await this.work;
		this.buffered.clear();
		this.edits.clear();
		for (const id of this.channelsCatchingUp)
			this.setChannelCatchingUp(id, false);
	}

	private startCatchUp(): void {
		if (!this.online || !this.hooks.intakeOpen() || this.work) return;
		const abort = new AbortController();
		this.abort = abort;
		const work = Promise.resolve()
			.then(() => this.run(abort.signal))
			.catch(() => {
				if (!abort.signal.aborted) {
					this.hooks.report(
						"Discord catch-up could not read local history state; it will retry.",
					);
					this.sweep = true;
					this.hooks.sweeping(true);
					this.scheduleRetry();
				}
			})
			.finally(() => {
				this.work = undefined;
				this.abort = undefined;
				if (abort.signal.aborted && this.sweep) this.startCatchUp();
			});
		this.work = work;
	}

	private async run(signal: AbortSignal): Promise<void> {
		signal.throwIfAborted();
		const scan = this.sweep;
		const known = this.hooks.state.bookmarks();
		const through = discordHistoryCutoff();
		const candidates = scan
			? this.history.candidates([
					...known.keys(),
					...this.hooks.state.followedSurfaces(),
					...this.hooks.threadIds(),
					...this.channelsCatchingUp,
				])
			: new Set(this.channelsCatchingUp);
		for (const id of candidates) this.setChannelCatchingUp(id, true);
		if (scan) {
			await retryDiscordWrite(() => {
				signal.throwIfAborted();
				const baseline =
					this.hooks.state.beginCatchUpDiscovery(this.initialBaseline) ??
					through;
				this.hooks.state.enrollCatchUpSurfaces(candidates, baseline);
			});
			signal.throwIfAborted();
			this.channelsEnrolled = true;
		}
		this.sweep = false;
		this.hooks.sweeping(false);
		for (const id of candidates) {
			signal.throwIfAborted();
			await this.hooks.waitForIngress(id);
			signal.throwIfAborted();
			await this.catchUpChannel(
				id,
				known.get(id) ?? this.hooks.state.bookmark(id),
				through,
				signal,
			);
		}
		signal.throwIfAborted();
		// A channel can first appear in ingress while startup or re-identification is gated.
		for (const id of this.buffered.keys()) {
			if (this.channelsCatchingUp.has(id)) continue;
			this.setChannelCatchingUp(id, true);
			await this.catchUpChannel(
				id,
				this.hooks.state.bookmark(id),
				through,
				signal,
			);
			signal.throwIfAborted();
		}
		if (this.channelsCatchingUp.size) this.scheduleRetry();
	}

	private async catchUpChannel(
		id: string,
		bookmark: string | undefined,
		through: string,
		signal: AbortSignal,
	): Promise<void> {
		try {
			const surface = await this.history.surface(id, signal);
			if (!surface?.readable) {
				if (surface) await this.commitCatchUpBatch(id, signal);
				this.unreadable.add(id);
				this.releaseBufferedCreates(id, false);
				return;
			}
			this.unreadable.delete(id);
			// Normally discovery has already committed the baseline. A first live write that
			// failed before registering a new channel can instead repair from its buffered create.
			const first = oldestFirst(this.buffered.get(id)?.values() ?? [])[0];
			let after =
				bookmark ?? (first ? (BigInt(first.id) - 1n).toString() : through);
			const floor = this.hooks.state.catchUpFloor();
			if (floor && compareDiscordIds(after, floor) < 0) after = floor;
			if (!bookmark)
				await retryDiscordWrite(() => {
					signal.throwIfAborted();
					this.hooks.state.baseline(id, after);
				});
			const history = await this.history.between(
				surface.channel,
				after,
				through,
				signal,
			);
			const merged = new Map(history.map((message) => [message.id, message]));
			await this.replayRange(id, after, through, merged, signal);
			await this.commitCatchUpBatch(id, signal);
			this.releaseBufferedCreates(id, true);
		} catch (error) {
			if (signal.aborted) return;
			if (isUnavailableDiscordHistory(error)) {
				this.unreadable.add(id);
				this.releaseBufferedCreates(id, false);
				return;
			}
			this.hooks.report(
				`Discord catch-up could not complete channel ${id}; it will retry.`,
			);
		}
	}

	private async commitCatchUpBatch(
		id: string,
		signal: AbortSignal,
	): Promise<void> {
		await retryDiscordWrite(() => {
			signal.throwIfAborted();
			this.hooks.state.finishCatchUp(id);
		});
		signal.throwIfAborted();
	}

	private async replayRange(
		id: string,
		after: string,
		through: string,
		merged: Map<string, Message>,
		signal: AbortSignal,
	): Promise<void> {
		const completed = new Set<string>();
		while (true) {
			for (const message of this.buffered.get(id)?.values() ?? []) {
				if (
					compareDiscordIds(message.id, after) > 0 &&
					compareDiscordIds(message.id, through) <= 0 &&
					!merged.has(message.id)
				)
					merged.set(message.id, message);
			}
			const next = oldestFirst(
				[...merged.values()].filter((message) => !completed.has(message.id)),
			);
			if (next.length === 0) {
				// No await between the last merge and dropping its consumed Gateway copies.
				for (const messageId of this.buffered.get(id)?.keys() ?? []) {
					if (compareDiscordIds(messageId, through) <= 0)
						this.buffered.get(id)?.delete(messageId);
				}
				return;
			}
			for (const message of next) {
				signal.throwIfAborted();
				if (!(await this.hooks.replay(message, signal, merged))) {
					signal.throwIfAborted();
					throw new Error("Discord catch-up admission stopped.");
				}
				completed.add(message.id);
			}
		}
	}

	private releaseBufferedCreates(id: string, advanceBookmark: boolean): void {
		const pending = this.buffered.get(id);
		this.buffered.delete(id);
		for (const message of oldestFirst(pending?.values() ?? []))
			this.hooks.live(this.latestVersion(message), advanceBookmark);
		this.edits.delete(id);
		this.setChannelCatchingUp(id, false);
	}

	private setChannelCatchingUp(id: string, pending: boolean): void {
		if (pending === this.channelsCatchingUp.has(id)) return;
		if (pending) this.channelsCatchingUp.add(id);
		else this.channelsCatchingUp.delete(id);
		this.hooks.processing(id, pending);
	}

	private afterResumeCutoff(message: Message): boolean {
		const floor = this.hooks.state.catchUpFloor();
		return !floor || compareDiscordIds(message.id, floor) > 0;
	}

	private scheduleRetry(): void {
		if (this.retry || !this.online || !this.hooks.intakeOpen()) return;
		this.retry = setTimeout(() => {
			this.retry = undefined;
			this.startCatchUp();
		}, RETRY_MS);
		this.retry.unref?.();
	}

	private clearRetry(): void {
		if (this.retry) clearTimeout(this.retry);
		this.retry = undefined;
	}
}

function oldestFirst(messages: Iterable<Message>): Message[] {
	return [...messages].sort((left, right) =>
		compareDiscordIds(left.id, right.id),
	);
}
