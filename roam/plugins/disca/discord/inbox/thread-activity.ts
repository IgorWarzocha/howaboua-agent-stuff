import type { DatabaseSync } from "node:sqlite";
import type { DiscordInboundTurn } from "../contracts.ts";

export interface DiscordThreadHeadsUp {
	threads: { id: string; name: string }[];
	count: number;
}

/** An admission-ordered activity marker, not a transcript or Discord lifecycle cache. */
export class DiscordThreadActivity {
	static create(db: DatabaseSync): void {
		db.exec(`
      CREATE TABLE IF NOT EXISTS disca_discord_managed_threads (
        id TEXT PRIMARY KEY, parent TEXT NOT NULL, key TEXT NOT NULL UNIQUE,
        state TEXT NOT NULL, payload TEXT NOT NULL, opener TEXT
      );
      CREATE INDEX IF NOT EXISTS disca_discord_managed_threads_parent ON disca_discord_managed_threads (parent, id);
      CREATE TABLE IF NOT EXISTS disca_discord_thread_activity (
        thread TEXT PRIMARY KEY, latest TEXT NOT NULL, presented TEXT
      );
    `);
	}

	private readonly db: DatabaseSync;
	private readonly excludedChannelIds: ReadonlySet<string> | undefined;

	constructor(db: DatabaseSync, excludedChannelIds?: ReadonlySet<string>) {
		this.db = db;
		this.excludedChannelIds = excludedChannelIds;
	}

	/** Call inside intake after this message was accepted, including catch-up intake. */
	record(turn: DiscordInboundTurn): void {
		if (
			turn.audience !== "room" ||
			turn.interactionPrompt !== undefined ||
			this.excludedChannelIds?.has(turn.channelId)
		)
			return;
		this.db
			.prepare(`
      INSERT INTO disca_discord_thread_activity (thread, latest)
      SELECT id, ? FROM disca_discord_managed_threads WHERE id = ? AND state = 'bound'
      ON CONFLICT(thread) DO UPDATE SET latest = excluded.latest
      WHERE (length(excluded.latest), excluded.latest) >
        (length(disca_discord_thread_activity.latest), disca_discord_thread_activity.latest)
    `)
			.run(turn.sourceMessageId, turn.channelId);
	}

	/** Consume inside the new parent claim, so retry reuses the exact retained prompt. */
	take(parentId: string): DiscordThreadHeadsUp | undefined {
		const exclude = JSON.stringify([...(this.excludedChannelIds ?? [])]);
		const pending = `FROM disca_discord_thread_activity AS activity
      JOIN disca_discord_managed_threads AS receipt ON receipt.id = activity.thread
      WHERE receipt.parent = ? AND receipt.state = 'bound' AND activity.presented IS NOT activity.latest
        AND receipt.id NOT IN (SELECT value FROM json_each(?))`;
		const rows = this.db
			.prepare(`SELECT thread, json_extract(receipt.payload, '$.name') AS name, count(*) OVER () AS total ${pending}
      ORDER BY length(latest) DESC, latest DESC LIMIT 3`)
			.all(parentId, exclude);
		const count = rows[0]?.["total"];
		if (typeof count !== "number") return undefined;
		this.db
			.prepare(`UPDATE disca_discord_thread_activity SET presented = latest
      WHERE thread IN (SELECT thread ${pending})`)
			.run(parentId, exclude);
		return {
			threads: rows.map((row) => ({
				id: String(row["thread"]),
				name: String(row["name"] ?? "thread"),
			})),
			count,
		};
	}
}
