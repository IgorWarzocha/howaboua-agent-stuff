import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { storedDate } from "./registry.ts";
import type { CallbackTicket, TrackedMessage } from "./types.ts";

export class CallbackError extends Error {
	readonly code: string;

	constructor(code: string) {
		super(code);
		this.code = code;
	}
}

function digestToken(token: string): string {
	return createHash("sha256").update(token).digest("hex");
}

const DUMMY_DIGEST = digestToken("discord-agent-bridge-miss");

type Issue = Omit<CallbackTicket, "tokenHash" | "postsRemaining"> & {
	maxPosts: number;
	ttlHours: number;
	now?: Date;
};

type Row = Record<string, SQLOutputValue>;

function attribution(row: Row) {
	return {
		messageId: String(row.message_id),
		channelId: String(row.channel_id),
		rootMessageId: String(row.root_message_id),
		hop: Number(row.hop),
		owner:
			row.owner_link_id === null
				? null
				: {
						linkId: String(row.owner_link_id),
						username: String(row.owner_username),
					},
		producerLinkId:
			row.producer_link_id === null ? null : String(row.producer_link_id),
		dmGrantId: row.dm_grant_id === null ? null : String(row.dm_grant_id),
	};
}

function trackedMessage(row?: Row): TrackedMessage | null {
	return row ? { ...attribution(row), isAgent: Boolean(row.is_agent) } : null;
}

export class CallbackStore {
	readonly #db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.#db = db;
		db.exec(`
      CREATE TABLE IF NOT EXISTS callback_tokens (
        token_hash TEXT PRIMARY KEY, channel_id TEXT NOT NULL, message_id TEXT NOT NULL,
        user_id TEXT NOT NULL, username TEXT NOT NULL, root_message_id TEXT NOT NULL,
        hop INTEGER NOT NULL, posts_remaining INTEGER NOT NULL, expires_at TEXT, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tracked_messages (
        message_id TEXT PRIMARY KEY, channel_id TEXT NOT NULL,
        root_message_id TEXT NOT NULL, hop INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS tracked_channel_root ON tracked_messages (channel_id, root_message_id);
    `);
		for (const table of ["callback_tokens", "tracked_messages"]) {
			const columns = new Set(
				db
					.prepare(`PRAGMA table_info(${table})`)
					.all()
					.map((row) => row.name),
			);
			const additions = [
				"owner_link_id",
				"owner_username",
				"producer_link_id",
				"dm_grant_id",
			];
			if (table === "callback_tokens") additions.push("agent_label");
			for (const name of additions) {
				if (!columns.has(name))
					db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} TEXT`);
			}
			if (table === "tracked_messages" && !columns.has("is_agent")) {
				db.exec(
					"ALTER TABLE tracked_messages ADD COLUMN is_agent INTEGER NOT NULL DEFAULT 0",
				);
			}
		}
	}

	issue(input: Issue) {
		const token = randomBytes(32).toString("base64url");
		const now = input.now ?? new Date();
		const expiresAt =
			input.ttlHours > 0
				? new Date(now.getTime() + input.ttlHours * 3_600_000)
				: null;
		this.#db
			.prepare(`
      INSERT INTO callback_tokens (
        token_hash, channel_id, message_id, user_id, username,
        root_message_id, hop, posts_remaining, expires_at, created_at,
        owner_link_id, owner_username, producer_link_id, agent_label, dm_grant_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
			.run(
				digestToken(token),
				input.channelId,
				input.messageId,
				input.userId,
				input.username,
				input.rootMessageId,
				input.hop,
				input.maxPosts,
				expiresAt?.toISOString() ?? null,
				now.toISOString(),
				input.owner?.linkId ?? null,
				input.owner?.username ?? null,
				input.producerLinkId ?? null,
				input.agentLabel ?? null,
				input.dmGrantId ?? null,
			);
		return { token, expiresAt };
	}

	peek(token: string, now = new Date()): CallbackTicket {
		const digest = token.length <= 128 ? digestToken(token) : DUMMY_DIGEST;
		const row = this.#db
			.prepare("SELECT * FROM callback_tokens WHERE token_hash = ?")
			.get(digest);
		const stored = String(row?.token_hash ?? DUMMY_DIGEST);
		if (
			!timingSafeEqual(Buffer.from(stored), Buffer.from(digest)) ||
			!row ||
			token.length > 128
		) {
			throw new CallbackError("missing");
		}
		if (row.expires_at !== null && now >= storedDate(String(row.expires_at)))
			throw new CallbackError("expired");
		return {
			...attribution(row),
			tokenHash: digest,
			userId: String(row.user_id),
			username: String(row.username),
			postsRemaining: Number(row.posts_remaining),
			agentLabel: row.agent_label === null ? null : String(row.agent_label),
		};
	}

	takePost(token: string, now = new Date()): CallbackTicket {
		const ticket = this.peek(token, now);
		const updated = this.#db
			.prepare(`
      UPDATE callback_tokens SET posts_remaining = posts_remaining - 1
      WHERE token_hash = ? AND posts_remaining > 0 RETURNING posts_remaining
    `)
			.get(ticket.tokenHash);
		if (!updated) throw new CallbackError("budget");
		return { ...ticket, postsRemaining: Number(updated.posts_remaining) };
	}

	refundPost(tokenHash: string): void {
		this.#db
			.prepare(`
      UPDATE callback_tokens SET posts_remaining = posts_remaining + 1 WHERE token_hash = ?
    `)
			.run(tokenHash);
	}

	track(message: TrackedMessage): boolean {
		const result = this.#db
			.prepare(`
      INSERT INTO tracked_messages (
        message_id, channel_id, root_message_id, hop,
        owner_link_id, owner_username, is_agent, producer_link_id, dm_grant_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(message_id) DO NOTHING
    `)
			.run(
				message.messageId,
				message.channelId,
				message.rootMessageId,
				message.hop,
				message.owner?.linkId ?? null,
				message.owner?.username ?? null,
				message.isAgent ? 1 : 0,
				message.producerLinkId ?? null,
				message.dmGrantId ?? null,
			);
		return result.changes === 1;
	}

	tracked(messageId: string, channelId: string): TrackedMessage | null {
		return trackedMessage(
			this.#db
				.prepare(`
      SELECT * FROM tracked_messages WHERE message_id = ? AND channel_id = ?
    `)
				.get(messageId, channelId),
		);
	}

	threadOwner(
		channelId: string,
		beforeMessageId: string,
	): TrackedMessage | null {
		return trackedMessage(
			this.#db
				.prepare(`
      SELECT * FROM tracked_messages
      WHERE channel_id = ? AND owner_link_id IS NOT NULL
        AND CAST(message_id AS INTEGER) < CAST(? AS INTEGER)
      ORDER BY CAST(message_id AS INTEGER) DESC LIMIT 1
    `)
				.get(channelId, beforeMessageId),
		);
	}

	chainMessageIds(channelId: string, rootId: string): Set<string> {
		const rows = this.#db
			.prepare(`
      SELECT message_id FROM tracked_messages WHERE channel_id = ? AND root_message_id = ?
    `)
			.all(channelId, rootId);
		return new Set(rows.map((row) => String(row.message_id)));
	}
}
