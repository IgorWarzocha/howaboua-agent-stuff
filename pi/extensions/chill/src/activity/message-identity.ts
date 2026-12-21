import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { type ActivityMessage, isActivityMessageType } from "./policy.js";

function messageKey(
	message: Pick<ActivityMessage, "customType" | "content" | "details">,
): string {
	return JSON.stringify([message.customType, message.content, message.details]);
}
function replayKey(timestamp: number, key: string): string {
	return `${timestamp}:${key}`;
}
/** Occurrence identity survives restamping and branch rebuilds, never deduplicates arrivals. */
export class ActivityMessageIdentity {
	private messageObjects = new WeakMap<object, string>();
	private readonly messageSources = new Map<
		string,
		{ key: string; entryId?: string }
	>();
	private readonly replayMessages = new Map<string, string[]>();
	private nextMessageId = 0;
	private unboundCount = 0;

	hasUnbound(): boolean {
		return this.unboundCount > 0;
	}

	bindEntry(id: string, entryId: string): void {
		const source = this.messageSources.get(id);
		if (!source || source.entryId !== undefined) return;
		source.entryId = entryId;
		this.unboundCount = Math.max(0, this.unboundCount - 1);
	}

	messageId(message: ActivityMessage, live = false): string {
		const existing = this.messageObjects.get(message);
		if (existing) return existing;
		let key: string | undefined;
		const replay = live
			? undefined
			: this.replayMessages.get(
					replayKey(message.timestamp, (key = messageKey(message))),
				);
		const id = replay?.shift() ?? `message:${++this.nextMessageId}`;
		this.messageObjects.set(message, id);
		if (!this.messageSources.has(id)) {
			this.messageSources.set(id, { key: key ?? messageKey(message) });
			this.unboundCount++;
		}
		return id;
	}

	/** Persistence restamps queued messages. Bind each occurrence to its actual branch entry. */
	reconcileMessages(entries: readonly SessionEntry[]): void {
		if (this.unboundCount === 0) return;
		const bound = new Set<string>();
		const pending = new Map<string, { key: string; entryId?: string }[]>();
		for (const source of this.messageSources.values()) {
			if (source.entryId !== undefined) {
				bound.add(source.entryId);
			} else {
				const matches = pending.get(source.key) ?? [];
				matches.push(source);
				pending.set(source.key, matches);
			}
		}
		if (pending.size === 0) {
			this.unboundCount = 0;
			return;
		}
		// Pop in arrival order without repeatedly shifting duplicate notices.
		for (const matches of pending.values()) matches.reverse();
		for (const entry of entries) {
			if (
				entry.type !== "custom_message" ||
				!entry.display ||
				!isActivityMessageType(entry.customType)
			)
				continue;
			if (bound.has(entry.id)) continue;
			const key = messageKey(entry);
			const source = pending.get(key)?.pop();
			if (source) {
				source.entryId = entry.id;
				bound.add(entry.id);
				this.unboundCount = Math.max(0, this.unboundCount - 1);
				if (this.unboundCount === 0) break;
			}
		}
	}

	prepareReplay(entries: readonly SessionEntry[]): void {
		this.replayMessages.clear();
		const byEntry = new Map<string, { id: string; key: string }>();
		for (const [id, source] of this.messageSources) {
			if (source.entryId !== undefined && !byEntry.has(source.entryId))
				byEntry.set(source.entryId, { id, key: source.key });
		}
		if (byEntry.size === 0) return;
		for (const entry of entries) {
			if (entry.type !== "custom_message") continue;
			const item = byEntry.get(entry.id);
			if (!item) continue;
			const key = replayKey(Date.parse(entry.timestamp), item.key);
			const matches = this.replayMessages.get(key) ?? [];
			matches.push(item.id);
			this.replayMessages.set(key, matches);
		}
	}

	source(id: string) {
		return this.messageSources.get(id);
	}
	remove(id: string) {
		const existing = this.messageSources.get(id);
		if (existing && existing.entryId === undefined)
			this.unboundCount = Math.max(0, this.unboundCount - 1);
		this.messageSources.delete(id);
	}
	reset() {
		this.messageObjects = new WeakMap();
		this.messageSources.clear();
		this.replayMessages.clear();
		this.unboundCount = 0;
	}
}
