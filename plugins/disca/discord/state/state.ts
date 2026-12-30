import { statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { DiscordMessageJournal } from "../inbox/message-journal.ts";
import { DiscordProgress } from "../delivery/progress.ts";
import { DiscordReceipts } from "../delivery/receipts.ts";
import { DiscordRouteStore } from "../inbox/routes.ts";
import { DiscordReactions } from "../inbox/reactions.ts";
import { DiscordThreadActivity } from "../inbox/thread-activity.ts";
import { DiscordThreadRhythm } from "../inbox/thread-rhythm.ts";
import { retryDiscordWrite } from "./state-write.ts";

export function openDiscordState(path: string): DatabaseSync {
	if (!statSync(path).isFile())
		throw new Error("Resident SQLite database is not a file.");
	const db = new DatabaseSync(path);
	try {
		db.exec("PRAGMA busy_timeout = 0; PRAGMA synchronous = FULL");
		return db;
	} catch (error) {
		db.close();
		throw error;
	}
}

export function writeDiscordState<T>(db: DatabaseSync, work: () => T): T {
	db.exec("BEGIN IMMEDIATE");
	try {
		const result = work();
		db.exec("COMMIT");
		return result;
	} catch (error) {
		try {
			if (db.isTransaction) db.exec("ROLLBACK");
		} catch (rollbackError) {
			// The writer's retry boundary must not repeat work on an unclean connection.
			throw new AggregateError(
				[error, rollbackError],
				"Discord state transaction could not be rolled back.",
			);
		}
		throw error;
	}
}

export function discordStateInitialized(db: DatabaseSync): boolean {
	return (
		db
			.prepare(
				"SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'disca_discord_settings'",
			)
			.get() !== undefined &&
		db
			.prepare(
				"SELECT 1 FROM disca_discord_settings WHERE key = 'host_schema_v1'",
			)
			.get() !== undefined
	);
}

/** Under the host mutex. Publishes the Discord tables and schema marker atomically. */
function initializeDiscordState(db: DatabaseSync): void {
	if (discordStateInitialized(db)) return;
	writeDiscordState(db, () => {
		createInboxSchema(db);
		DiscordRouteStore.create(db);
		DiscordMessageJournal.create(db);
		DiscordReceipts.create(db);
		DiscordProgress.create(db);
		DiscordThreadActivity.create(db);
		DiscordRouteStore.initializeSequence(db);
		db.exec(
			"INSERT INTO disca_discord_settings VALUES ('host_schema_v1', '1')",
		);
	});
}

/** Called under the resident lock after Harness opens to initialise Discord tables on fresh state. */
export async function ensureDiscordState(
	residentPath: string,
	existing = false,
): Promise<void> {
	const db = openDiscordState(residentPath);
	try {
		await retryDiscordWrite(() => {
			if (existing && !discordStateInitialized(db))
				throw new Error(
					"The original Discord delivery history is unavailable. Restore it before reconnecting.",
				);
			initializeDiscordState(db);
			// Newer than the first schema, so an agent from before them gets the tables here.
			DiscordReactions.create(db);
			DiscordThreadRhythm.create(db);
		});
	} finally {
		db.close();
	}
}

function createInboxSchema(db: DatabaseSync): void {
	db.exec(`
    CREATE TABLE IF NOT EXISTS disca_discord_events (
      seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, channel TEXT NOT NULL,
      cause TEXT NOT NULL, state TEXT NOT NULL, actor TEXT NOT NULL, body TEXT, batch TEXT
    );
    CREATE INDEX IF NOT EXISTS disca_discord_events_pending ON disca_discord_events(state, cause, seq);
    CREATE INDEX IF NOT EXISTS disca_discord_events_surface ON disca_discord_events(channel, state, cause, seq);
    CREATE INDEX IF NOT EXISTS disca_discord_events_active_batch ON disca_discord_events(batch) WHERE state = 'active';
    CREATE TABLE IF NOT EXISTS disca_discord_buckets (channel TEXT PRIMARY KEY, threshold INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS disca_discord_turns (
      request TEXT PRIMARY KEY, channel TEXT NOT NULL, audience TEXT NOT NULL,
      cause TEXT NOT NULL, prompt TEXT, wait_started INTEGER, final TEXT, final_key TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS disca_discord_one_active ON disca_discord_turns((1)) WHERE prompt IS NOT NULL;
    CREATE TABLE IF NOT EXISTS disca_discord_intermediate_output (
      seq INTEGER PRIMARY KEY, request TEXT NOT NULL, entry TEXT NOT NULL, blocks TEXT NOT NULL,
      UNIQUE(request, entry)
    );
    CREATE TABLE IF NOT EXISTS disca_discord_deleted (message TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS disca_discord_activity (channel TEXT PRIMARY KEY, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS disca_discord_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS disca_discord_bookmarks (channel TEXT PRIMARY KEY, message TEXT);
    CREATE TABLE IF NOT EXISTS disca_discord_catchup (channel TEXT PRIMARY KEY);
  `);
}
