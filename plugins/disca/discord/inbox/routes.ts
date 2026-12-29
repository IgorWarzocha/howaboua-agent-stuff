import type { DatabaseSync } from "node:sqlite";
import type { DiscordInboundTurn, DiscordMessageHandle } from "../contracts.ts";

export interface DiscordMessageRoute extends DiscordMessageHandle {
	handle: string;
}

export interface DiscordRoutes {
	channel?: { channelId: string; channelLabel: string } | undefined;
	messages: DiscordMessageRoute[];
	messageHandlesById: ReadonlyMap<string, string>;
}

const MAX_HANDLE = Number.MAX_SAFE_INTEGER - 1;

/** The inbox owns the transaction containing both the allocation and the work referencing it. */
export class DiscordRouteStore {
	private readonly byHandle;
	private readonly byMessage;
	private readonly insert;
	private readonly advance;

	private readonly db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
		this.byHandle = db.prepare(
			"SELECT handle, channel, message FROM disca_discord_routes WHERE handle = ?",
		);
		this.byMessage = db.prepare(
			"SELECT handle, channel, message FROM disca_discord_routes WHERE message = ?",
		);
		this.insert = db.prepare(
			"INSERT INTO disca_discord_routes (handle, channel, message) VALUES (?, ?, ?)",
		);
		this.advance = db.prepare(
			"UPDATE disca_discord_route_sequence SET last = last + 1 WHERE id = 1 AND last < ? RETURNING last",
		);
	}

	static create(db: DatabaseSync): void {
		db.exec(`
      CREATE TABLE IF NOT EXISTS disca_discord_routes (
        handle TEXT PRIMARY KEY, channel TEXT NOT NULL, message TEXT NOT NULL UNIQUE
      );
      CREATE TABLE IF NOT EXISTS disca_discord_route_sequence (
        id INTEGER PRIMARY KEY CHECK (id = 1), last INTEGER NOT NULL CHECK (last >= 0)
      );
    `);
	}

	static initializeSequence(db: DatabaseSync): void {
		db.prepare(
			"INSERT OR IGNORE INTO disca_discord_route_sequence (id, last) VALUES (1, 0)",
		).run();
	}

	findHandle(handle: string): DiscordMessageRoute | undefined {
		return decodeRoute(this.byHandle.get(handle));
	}

	findMessage(messageId: string): DiscordMessageRoute | undefined {
		return decodeRoute(this.byMessage.get(messageId));
	}

	getOrCreate(source: DiscordMessageHandle): DiscordMessageRoute {
		const existing = this.findMessage(source.messageId);
		if (existing) {
			if (existing.channelId !== source.channelId)
				throw new Error("Discord route channel changed.");
			return existing;
		}
		assertDiscordId(source.messageId);
		assertDiscordId(source.channelId);
		if (!this.db.isTransaction)
			throw new Error(
				"Allocating a Discord route requires an inbox transaction.",
			);

		const next = this.advance.get(MAX_HANDLE)?.["last"];
		if (typeof next !== "number")
			throw new Error("Discord message handles exhausted.");
		const route = {
			handle: `m${next}`,
			channelId: source.channelId,
			messageId: source.messageId,
		};
		this.insert.run(route.handle, route.channelId, route.messageId);
		return route;
	}
}

function decodeRoute(
	row: Record<string, unknown> | undefined,
): DiscordMessageRoute | undefined {
	if (!row) return undefined;
	const { handle, channel, message } = row;
	if (
		typeof handle !== "string" ||
		typeof channel !== "string" ||
		typeof message !== "string"
	) {
		throw new Error("Invalid persisted Discord route.");
	}
	const route = { handle, channelId: channel, messageId: message };
	return isValidDiscordRoute(route) ? route : undefined;
}

function isValidDiscordRoute({
	handle,
	channelId,
	messageId,
}: DiscordMessageRoute): boolean {
	const number = Number(handle.slice(1));
	return (
		/^m[1-9]\d*$/u.test(handle) &&
		Number.isSafeInteger(number) &&
		number <= MAX_HANDLE &&
		isDiscordId(channelId) &&
		isDiscordId(messageId)
	);
}

export function buildDiscordRoutes(
	turns: readonly DiscordInboundTurn[],
	store: DiscordRouteStore,
): DiscordRoutes {
	const channel = currentChannel(turns);
	const messages: DiscordMessageRoute[] = [];
	const messageHandlesById = new Map<string, string>();
	const visited = new Set<string>();
	const addMessage = (messageId: string) => {
		if (visited.has(messageId)) return;
		visited.add(messageId);
		const source = turns
			.map((turn) => turn.handles[messageId])
			.find((candidate) => candidate !== undefined);
		if (!source) {
			// Preserve a previously known label even when this packet contributes no new route.
			const existing = store.findMessage(messageId);
			if (existing) messageHandlesById.set(messageId, existing.handle);
			return;
		}
		if (source.channelId !== channel?.channelId)
			throw new Error("Invalid cross-channel context route.");
		const route = store.getOrCreate(source);
		if (!messageHandlesById.has(route.messageId)) messages.push(route);
		messageHandlesById.set(route.messageId, route.handle);
	};

	for (const turn of turns) addMessage(turn.replyToMessageId);
	for (const turn of turns) {
		for (const item of turn.context) addMessage(item.messageId);
	}
	// An edge alone can refer to a known label, never create a send route.
	for (const turn of turns) {
		for (const { reply } of [turn, ...turn.context]) {
			if (
				!reply ||
				!("parentId" in reply) ||
				messageHandlesById.has(reply.parentId)
			)
				continue;
			const existing = store.findMessage(reply.parentId);
			if (existing && existing.channelId === turn.channelId)
				messageHandlesById.set(reply.parentId, existing.handle);
		}
	}
	return { channel, messages, messageHandlesById };
}

function currentChannel(
	turns: readonly DiscordInboundTurn[],
): { channelId: string; channelLabel: string } | undefined {
	const first = turns[0];
	if (!first) return;
	if (turns.some((turn) => turn.channelId !== first.channelId)) {
		throw new Error("A Discord batch cannot mix channels.");
	}
	return { channelId: first.channelId, channelLabel: first.channelLabel };
}

function assertDiscordId(id: string): void {
	if (!isDiscordId(id)) throw new Error(`Invalid internal Discord id: ${id}`);
}

function isDiscordId(id: string): boolean {
	return /^[1-9]\d*$/u.test(id);
}
