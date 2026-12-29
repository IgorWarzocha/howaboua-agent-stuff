import type { DatabaseSync } from "node:sqlite";

export interface DiscordReaction {
	channelId: string;
	messageId: string;
	emoji: string;
	userId: string;
	userName: string;
	/** Who wrote the message. Null when the agent did. */
	author: string | null;
	excerpt: string;
}

const KEPT_PER_CHANNEL = 200;

/** Reactions wait here for the channel's next turn. They never start one. */
export class DiscordReactions {
	static create(db: DatabaseSync): void {
		db.exec(`
      CREATE TABLE IF NOT EXISTS disca_discord_reactions (
        seq INTEGER PRIMARY KEY, channel TEXT NOT NULL, message TEXT NOT NULL, emoji TEXT NOT NULL,
        user TEXT NOT NULL, name TEXT NOT NULL, author TEXT, excerpt TEXT NOT NULL,
        UNIQUE (message, emoji, user)
      );
      CREATE INDEX IF NOT EXISTS disca_discord_reactions_channel ON disca_discord_reactions (channel, seq);
    `);
	}

	private readonly db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
	}

	add(reaction: DiscordReaction): void {
		this.db
			.prepare(`INSERT OR IGNORE INTO disca_discord_reactions
      (channel, message, emoji, user, name, author, excerpt) VALUES (?, ?, ?, ?, ?, ?, ?)`)
			.run(
				reaction.channelId,
				reaction.messageId,
				reaction.emoji,
				reaction.userId,
				reaction.userName,
				reaction.author,
				reaction.excerpt,
			);
		this.db
			.prepare(`DELETE FROM disca_discord_reactions WHERE channel = ? AND seq NOT IN
      (SELECT seq FROM disca_discord_reactions WHERE channel = ? ORDER BY seq DESC LIMIT ?)`)
			.run(reaction.channelId, reaction.channelId, KEPT_PER_CHANNEL);
	}

	/** Forget one person's reaction, everybody's with one emoji, or all of them on a message. */
	remove(messageId: string, emoji?: string, userId?: string): void {
		this.db
			.prepare(`DELETE FROM disca_discord_reactions WHERE message = ?
      AND (? IS NULL OR emoji = ?) AND (? IS NULL OR user = ?)`)
			.run(
				messageId,
				emoji ?? null,
				emoji ?? null,
				userId ?? null,
				userId ?? null,
			);
	}

	/** Consume inside the claim. The turn keeps its prompt, so a retry shows them again. */
	take(channelId: string): DiscordReaction[] {
		const rows = this.db
			.prepare(
				"SELECT * FROM disca_discord_reactions WHERE channel = ? ORDER BY seq",
			)
			.all(channelId);
		this.db
			.prepare("DELETE FROM disca_discord_reactions WHERE channel = ?")
			.run(channelId);
		return rows.map((row) => ({
			channelId,
			messageId: String(row["message"]),
			emoji: String(row["emoji"]),
			userId: String(row["user"]),
			userName: String(row["name"]),
			author: row["author"] === null ? null : String(row["author"]),
			excerpt: String(row["excerpt"]),
		}));
	}
}
