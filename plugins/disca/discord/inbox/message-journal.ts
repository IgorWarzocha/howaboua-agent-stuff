import type { DatabaseSync } from "node:sqlite";
import type {
	DiscordInboundTurn,
	DiscordSessionMessage,
} from "../contracts.ts";

interface JournalPayload {
	message: DiscordSessionMessage;
	source: DiscordInboundTurn;
}
/** Not somebody's message, so no edit or deletion revises it. */
type ReactionPayload = Pick<JournalPayload, "message">;

/** Transport outbox for session appends. Keep the identity after acknowledgement for deduplication. */
export class DiscordMessageJournal {
	static create(db: DatabaseSync): void {
		db.exec(`
      CREATE TABLE IF NOT EXISTS disca_discord_session_messages (
        seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, channel TEXT NOT NULL, payload TEXT,
        dispatched INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS disca_discord_session_messages_pending ON disca_discord_session_messages(seq) WHERE payload IS NOT NULL;
      CREATE INDEX IF NOT EXISTS disca_discord_session_messages_channel ON disca_discord_session_messages(channel, seq);
      CREATE TABLE IF NOT EXISTS disca_discord_session_wakes (
        request TEXT PRIMARY KEY, boundary INTEGER NOT NULL
      );
    `);
	}

	private readonly db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
	}

	has(id: string): boolean {
		return (
			this.db
				.prepare("SELECT 1 FROM disca_discord_session_messages WHERE id = ?")
				.get(id) !== undefined
		);
	}

	retain(payload: JournalPayload): void {
		this.insert(payload);
	}

	retainReactions(message: DiscordSessionMessage): void {
		this.insert({ message });
	}

	private insert(payload: JournalPayload | ReactionPayload): void {
		const { message } = payload;
		this.db
			.prepare(
				"INSERT INTO disca_discord_session_messages (id, channel, payload) VALUES (?, ?, ?)",
			)
			.run(message.id, message.channelId, JSON.stringify(payload));
	}

	seal(
		requestId: string,
		channelId: string,
		render: (turn: DiscordInboundTurn) => string,
	): void {
		// Freeze the same-room sequence once, inside the wake transaction. Acknowledged,
		// in-flight and passive history outside this seal may be behind a window cut.
		const pending = this.db
			.prepare(`SELECT id, payload FROM disca_discord_session_messages
			WHERE channel = ? AND payload IS NOT NULL AND dispatched = 0
			AND json_type(payload, '$.source') IS NOT NULL ORDER BY seq`)
			.all(channelId);
		const update = this.db.prepare(
			"UPDATE disca_discord_session_messages SET payload = ? WHERE id = ?",
		);
		for (const { id, payload } of pending) {
			if (typeof id !== "string" || typeof payload !== "string")
				throw new Error("Invalid Discord journal row.");
			const entry = decodePayload(payload);
			const text = render(entry.source);
			if (text === entry.message.text) continue;
			entry.message.text = text;
			update.run(JSON.stringify(entry), id);
		}
		this.db
			.prepare(`INSERT INTO disca_discord_session_wakes (request, boundary)
      SELECT ?, coalesce(max(seq), 0) FROM disca_discord_session_messages WHERE channel = ?`)
			.run(requestId, channelId);
	}

	boundary(requestId: string): number | undefined {
		const boundary = this.db
			.prepare(
				"SELECT boundary FROM disca_discord_session_wakes WHERE request = ?",
			)
			.get(requestId)?.["boundary"];
		return typeof boundary === "number" ? boundary : undefined;
	}

	next(scope?: {
		channelId: string;
		boundary: number;
	}): DiscordSessionMessage | undefined {
		if (!scope) return this.nextPassive();
		const row = this.db
			.prepare(`SELECT payload FROM disca_discord_session_messages
      WHERE channel = ? AND seq <= ? AND payload IS NOT NULL
      ORDER BY json_type(payload, '$.source') IS NOT NULL, seq LIMIT 1`)
			.get(scope.channelId, scope.boundary);
		return typeof row?.["payload"] === "string"
			? decodePayload(row["payload"]).message
			: undefined;
	}

	nextPassive(
		includes?: (channelId: string) => boolean,
	): DiscordSessionMessage | undefined {
		// Respect other rooms' queued triggers even when they share the main conversation.
		const query = `SELECT message.channel, message.payload FROM disca_discord_session_messages AS message
      WHERE message.payload IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM disca_discord_catchup WHERE channel = message.channel)
      AND NOT EXISTS (
        SELECT 1 FROM disca_discord_events AS event JOIN disca_discord_session_messages AS trigger ON trigger.id = event.id
        WHERE event.state = 'queued' AND event.channel = message.channel AND trigger.seq <= message.seq
      ) ORDER BY message.seq`;
		if (!includes) {
			const payload = this.db.prepare(`${query} LIMIT 1`).get()?.["payload"];
			return typeof payload === "string"
				? decodePayload(payload).message
				: undefined;
		}
		for (const { channel, payload } of this.db.prepare(query).iterate()) {
			if (
				typeof channel === "string" &&
				typeof payload === "string" &&
				includes(channel)
			)
				return decodePayload(payload).message;
		}
	}

	/** This post is already appended or must be appended by this request's sealed boundary. */
	readyForWake(id: string, requestId: string): boolean {
		return (
			this.db
				.prepare(`SELECT 1 FROM disca_discord_session_messages AS message WHERE message.id = ? AND (
      (message.payload IS NULL AND message.dispatched = 1) OR
      (message.payload IS NOT NULL AND EXISTS (
        SELECT 1 FROM disca_discord_session_wakes AS wake JOIN disca_discord_turns AS turn ON turn.request = wake.request
        WHERE wake.request = ? AND turn.channel = message.channel AND message.seq <= wake.boundary
      ))
    )`)
				.get(id, requestId) !== undefined
		);
	}

	// An interrupted delivery may already be committed on the session side. Never revise its replay bytes.
	dispatch(id: string): void {
		this.db
			.prepare(
				"UPDATE disca_discord_session_messages SET dispatched = 1 WHERE id = ?",
			)
			.run(id);
	}

	reconcile(
		messageId: string,
		revise: (payload: JournalPayload) => JournalPayload | undefined,
	): boolean {
		const pending = this.db
			.prepare(`SELECT id, payload FROM disca_discord_session_messages AS message
      WHERE message.payload IS NOT NULL AND message.dispatched = 0
        AND NOT EXISTS (SELECT 1 FROM disca_discord_session_wakes AS wake JOIN disca_discord_turns ON disca_discord_turns.request = wake.request
          WHERE disca_discord_turns.prompt IS NOT NULL AND disca_discord_turns.channel = message.channel AND wake.boundary >= message.seq)
        AND (message.id = ? OR json_extract(message.payload, '$.source.replyToMessageId') = ?
          OR json_extract(message.payload, '$.source.reply.parentId') = ? OR EXISTS (SELECT 1 FROM json_each(message.payload, '$.source.context')
            WHERE json_extract(value, '$.messageId') = ? OR json_extract(value, '$.reply.parentId') = ?))`)
			.all(messageId, messageId, messageId, messageId, messageId);
		for (const row of pending) {
			if (typeof row["id"] !== "string" || typeof row["payload"] !== "string")
				throw new Error("Invalid Discord journal row.");
			const revision = revise(decodePayload(row["payload"]));
			this.db
				.prepare(
					"UPDATE disca_discord_session_messages SET payload = ? WHERE id = ?",
				)
				.run(revision ? JSON.stringify(revision) : null, row["id"]);
		}
		return pending.length > 0;
	}

	acknowledge(id: string): void {
		this.db
			.prepare(
				"UPDATE disca_discord_session_messages SET payload = NULL WHERE id = ?",
			)
			.run(id);
	}
}

function decodePayload(value: string): JournalPayload {
	// Only transport-owned, typed writes populate this journal.
	return JSON.parse(value) as JournalPayload;
}
