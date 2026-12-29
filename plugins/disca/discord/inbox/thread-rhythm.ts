import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export interface QuietThread {
	thread: string;
	spellId: string;
	quietSinceMs: number;
}
export type ThreadRestPlan =
	| { quiet: QuietThread; readyAt?: never }
	| { quiet?: never; readyAt?: number };

/** Threads the agent spoke in and hasn't tidied up after. Each waits for its own quiet, apart from the agent's naps. */
export class DiscordThreadRhythm {
	static create(db: DatabaseSync): void {
		db.exec(`
      CREATE TABLE IF NOT EXISTS disca_discord_thread_rhythm (
        thread TEXT PRIMARY KEY, at INTEGER NOT NULL, spell TEXT NOT NULL
      );
    `);
	}

	private readonly db: DatabaseSync;
	private readonly quietMs: number;

	constructor(db: DatabaseSync, quietMs: number) {
		this.db = db;
		this.quietMs = quietMs;
	}

	/** Channels that aren't threads of the agent's are left alone. */
	spoke(channelId: string, now: number): void {
		this.db
			.prepare(`INSERT INTO disca_discord_thread_rhythm (thread, at, spell)
      SELECT id, ?, ? FROM disca_discord_managed_threads WHERE id = ? AND state = 'bound'
      ON CONFLICT(thread) DO UPDATE SET at = excluded.at, spell = excluded.spell`)
			.run(now, randomUUID(), channelId);
	}

	plan(now: number, processing: ReadonlySet<string>): ThreadRestPlan {
		let readyAt: number | undefined;
		for (const row of this.db
			.prepare(`SELECT thread, spell, max(rhythm.at, coalesce(activity.at, 0)) AS last
      FROM disca_discord_thread_rhythm AS rhythm
      LEFT JOIN disca_discord_activity AS activity ON activity.channel = rhythm.thread ORDER BY last`)
			.all()) {
			const thread = String(row["thread"]);
			if (processing.has(thread)) continue;
			const quietSinceMs = Number(row["last"]);
			const due = quietSinceMs + this.quietMs;
			if (due <= now)
				return {
					quiet: { thread, spellId: String(row["spell"]), quietSinceMs },
				};
			readyAt = Math.min(readyAt ?? Infinity, due);
		}
		return readyAt === undefined ? {} : { readyAt };
	}

	/** One try. A turn since then has its own spell and stays. */
	done({ thread, spellId }: QuietThread): void {
		this.db
			.prepare(
				"DELETE FROM disca_discord_thread_rhythm WHERE thread = ? AND spell = ?",
			)
			.run(thread, spellId);
	}
}
