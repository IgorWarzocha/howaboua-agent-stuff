import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import type { DiscordTurn } from "../inbox/turn-store.ts";
import { retryDiscordWrite } from "../state/state-write.ts";

/** A connection that cannot delete its posts shows no progress either. */
export interface ProgressConnection {
	postProgress?(channelId: string, nonce: string): Promise<string>;
	deleteMessage?(channelId: string, messageId: string): Promise<void>;
}

/** Indication never receives model content. Cleanup joins the in-flight POST before deleting. */
export class DiscordProgress {
	private readonly db: DatabaseSync;
	private readonly sender: () => ProgressConnection;
	private readonly report: (error: string) => void;

	constructor(
		db: DatabaseSync,
		sender: () => ProgressConnection,
		report: (error: string) => void,
	) {
		this.db = db;
		this.sender = sender;
		this.report = report;
	}

	static create(db: DatabaseSync): void {
		db.exec(`CREATE TABLE IF NOT EXISTS disca_discord_progress (request TEXT PRIMARY KEY, channel TEXT NOT NULL, message TEXT);
      CREATE INDEX IF NOT EXISTS disca_discord_progress_known ON disca_discord_progress(request) WHERE message IS NOT NULL;`);
	}

	showWhileWorking(
		turn: DiscordTurn,
		signal: AbortSignal,
	): () => Promise<void> {
		const lifetime = new AbortController();
		const wait = AbortSignal.any([signal, lifetime.signal]);
		const posting = delay(2_000, undefined, { signal: wait })
			.then(async () => {
				if (wait.aborted || !this.sender().postProgress) return;
				const { requestId, channelId } = turn;
				const started = await retryDiscordWrite(() => {
					if (wait.aborted) return false;
					return (
						this.db
							.prepare(
								"INSERT OR IGNORE INTO disca_discord_progress (request, channel) VALUES (?, ?)",
							)
							.run(requestId, channelId).changes !== 0
					);
				});
				if (!started) return;
				if (wait.aborted) {
					// There was no Discord write; leave no in-flight fence for this request.
					await retryDiscordWrite(() =>
						this.db
							.prepare("DELETE FROM disca_discord_progress WHERE request = ?")
							.run(requestId),
					);
					return;
				}
				const nonce = createHash("sha256")
					.update(`progress:${requestId}`)
					.digest("hex")
					.slice(0, 24);
				const message = await this.sender().postProgress?.(channelId, nonce);
				if (!message) return;
				await retryDiscordWrite(() =>
					this.db
						.prepare(
							"UPDATE disca_discord_progress SET message = ? WHERE request = ?",
						)
						.run(message, requestId),
				);
			})
			.catch(() => {
				if (!wait.aborted)
					this.report("Discord progress post was not confirmed.");
			});
		return async () => {
			lifetime.abort();
			await posting;
			await this.cleanKnown(turn.requestId);
		};
	}

	async cleanKnown(requestId?: string): Promise<void> {
		const rows = requestId
			? this.db
					.prepare(
						"SELECT * FROM disca_discord_progress WHERE message IS NOT NULL AND request = ?",
					)
					.all(requestId)
			: this.db
					.prepare(
						"SELECT * FROM disca_discord_progress WHERE message IS NOT NULL",
					)
					.all();
		for (const row of rows) {
			const { channel, message, request } = row;
			if (
				typeof channel !== "string" ||
				typeof message !== "string" ||
				typeof request !== "string"
			)
				continue;
			try {
				const connection = this.sender();
				if (!connection.deleteMessage) return;
				await connection.deleteMessage(channel, message);
				await retryDiscordWrite(() =>
					this.db
						.prepare(
							"UPDATE disca_discord_progress SET message = NULL WHERE request = ?",
						)
						.run(request),
				);
			} catch {
				this.report(
					"Could not remove a Discord progress indicator; will check on reconnect.",
				);
			}
		}
	}
}
