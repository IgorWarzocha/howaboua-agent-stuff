import type { DatabaseSync } from "node:sqlite";

const insertBaseline = `INSERT INTO disca_discord_bookmarks VALUES (?, ?) ON CONFLICT(channel)
  DO UPDATE SET message = excluded.message WHERE disca_discord_bookmarks.message IS NULL`;

/** Surface enrollment and a monotonic Discord snowflake cursor, independent of wake state. */
export class DiscordBookmarks {
	private readonly db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
	}

	get(channelId: string): string | undefined {
		const message = this.db
			.prepare("SELECT message FROM disca_discord_bookmarks WHERE channel = ?")
			.get(channelId)?.["message"];
		return typeof message === "string" ? message : undefined;
	}

	list(): ReadonlyMap<string, string> {
		const result = new Map<string, string>();
		for (const { channel, message } of this.db
			.prepare(
				"SELECT channel, message FROM disca_discord_bookmarks WHERE message IS NOT NULL",
			)
			.all()) {
			if (typeof channel !== "string" || typeof message !== "string")
				throw new Error("Invalid Discord bookmark.");
			result.set(channel, message);
		}
		return result;
	}

	follow(channelId: string): void {
		assertSnowflake(channelId);
		this.db
			.prepare(
				"INSERT OR IGNORE INTO disca_discord_bookmarks (channel) VALUES (?)",
			)
			.run(channelId);
	}

	followed(): string[] {
		return this.db
			.prepare("SELECT channel FROM disca_discord_bookmarks")
			.all()
			.map(({ channel }) => {
				if (typeof channel !== "string")
					throw new Error("Invalid Discord surface identity.");
				return channel;
			});
	}

	baseline(channelId: string, messageId: string): void {
		assertSnowflake(channelId);
		assertSnowflake(messageId);
		this.db.prepare(insertBaseline).run(channelId, messageId);
	}

	beginDiscovery(proposed: string): string | undefined {
		assertSnowflake(proposed);
		this.db
			.prepare(
				"INSERT OR IGNORE INTO disca_discord_settings VALUES ('catchup_discovery', ?)",
			)
			.run(proposed);
		const value = this.db
			.prepare(
				"SELECT value FROM disca_discord_settings WHERE key = 'catchup_discovery'",
			)
			.get()?.["value"];
		if (typeof value !== "string")
			throw new Error("Missing Discord discovery cutoff.");
		return value === "done" ? undefined : value;
	}

	/** Every first-sweep candidate must have its baseline before the cutover is complete. */
	enroll(channels: Iterable<string>, cutoff: string): void {
		assertSnowflake(cutoff);
		const insert = this.db.prepare(insertBaseline);
		for (const channel of channels) {
			assertSnowflake(channel);
			insert.run(channel, cutoff);
		}
		this.db.exec(
			"UPDATE disca_discord_settings SET value = 'done' WHERE key = 'catchup_discovery' AND value != 'done'",
		);
	}

	advance(channelId: string, messageId: string): void {
		assertSnowflake(channelId);
		assertSnowflake(messageId);
		this.db
			.prepare(`INSERT INTO disca_discord_bookmarks VALUES (?, ?) ON CONFLICT(channel)
      DO UPDATE SET message = excluded.message
      WHERE disca_discord_bookmarks.message IS NULL OR
        (length(excluded.message), excluded.message) >
        (length(disca_discord_bookmarks.message), disca_discord_bookmarks.message)`)
			.run(channelId, messageId);
	}

	floor(): string | undefined {
		const value = this.db
			.prepare(
				"SELECT value FROM disca_discord_settings WHERE key = 'catchup_floor'",
			)
			.get()?.["value"];
		return typeof value === "string" ? value : undefined;
	}

	discardThrough(messageId: string): void {
		assertSnowflake(messageId);
		this.db
			.prepare(`INSERT INTO disca_discord_settings VALUES ('catchup_floor', ?) ON CONFLICT(key)
      DO UPDATE SET value = excluded.value WHERE (length(excluded.value), excluded.value) >
        (length(disca_discord_settings.value), disca_discord_settings.value)`)
			.run(messageId);
	}
}

function assertSnowflake(id: string): void {
	if (!/^(?:0|[1-9]\d{0,19})$/u.test(id))
		throw new Error("Invalid Discord bookmark identity.");
}
