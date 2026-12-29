import type { DatabaseSync } from "node:sqlite";
import type { DiscaConfig } from "../config.ts";
import type { DiscordInboundTurn } from "../contracts.ts";

const ADMISSION_IDLE_MS = 5_000;

type WakeConfig = Pick<
	DiscaConfig,
	| "maxQueue"
	| "attachmentRetentionDays"
	| "ambientWakeMinMessages"
	| "ambientWakeMaxMessages"
>;

/** Wake event transitions, including catch-up batching and quiet-time eligibility. Mutate inside the inbox transaction. */
export class DiscordWakeQueue {
	private readonly db: DatabaseSync;
	private readonly config: WakeConfig;
	private readonly random: () => number;

	constructor(db: DatabaseSync, config: WakeConfig, random: () => number) {
		this.db = db;
		this.config = config;
		this.random = random;
	}

	get queued(): number {
		return this.count(
			"SELECT count(*) AS n FROM disca_discord_events WHERE state = 'queued'",
		);
	}

	has(id: string): boolean {
		return (
			this.db
				.prepare("SELECT 1 FROM disca_discord_events WHERE id = ?")
				.get(id) !== undefined
		);
	}

	eventsWithoutSessionMessages(): DiscordInboundTurn[] {
		return this.db
			.prepare(`SELECT disca_discord_events.body FROM disca_discord_events
      WHERE state IN ('queued', 'ambient') AND NOT EXISTS (SELECT 1 FROM disca_discord_session_messages WHERE id = disca_discord_events.id)
      ORDER BY disca_discord_events.seq`)
			.all()
			.map((row) => decodeTurn(row["body"]));
	}

	private ambientThreshold(channelId: string): number {
		if (
			!this.db
				.prepare("SELECT 1 FROM disca_discord_buckets WHERE channel = ?")
				.get(channelId)
		) {
			const { ambientWakeMinMessages: min, ambientWakeMaxMessages: max } =
				this.config;
			this.db
				.prepare("INSERT INTO disca_discord_buckets VALUES (?, ?)")
				.run(channelId, min + Math.floor(this.random() * (max - min + 1)));
		}
		return this.count(
			"SELECT threshold AS n FROM disca_discord_buckets WHERE channel = ?",
			channelId,
		);
	}

	enqueue(turn: DiscordInboundTurn): "accepted" | "full" {
		if (turn.cause === "directed" && this.queued >= this.config.maxQueue)
			return "full";
		this.db
			.prepare(
				"INSERT INTO disca_discord_events (id,channel,cause,state,actor,body) VALUES (?,?,?,?,?,?)",
			)
			.run(
				turn.id,
				turn.channelId,
				turn.cause,
				turn.cause === "directed" ? "queued" : "ambient",
				turn.actor,
				JSON.stringify(turn),
			);
		if (turn.cause === "directed") {
			this.db
				.prepare(
					"UPDATE disca_discord_events SET state = 'done', body = NULL WHERE channel = ? AND state = 'ambient'",
				)
				.run(turn.channelId);
			this.db
				.prepare("DELETE FROM disca_discord_buckets WHERE channel = ?")
				.run(turn.channelId);
			return "accepted";
		}
		if (turn.actor === "sibling") {
			const cutoff =
				Date.now() - this.config.attachmentRetentionDays * 86_400_000;
			this.db
				.prepare(`UPDATE disca_discord_events SET state = 'done', body = NULL
        WHERE state = 'ambient' AND actor = 'sibling'
        AND (unixepoch(json_extract(body, '$.receivedAt')) * 1000 < ? OR seq NOT IN
          (SELECT seq FROM disca_discord_events WHERE state = 'ambient' AND actor = 'sibling' ORDER BY seq DESC LIMIT ?))`)
				.run(cutoff, this.config.maxQueue);
			return "accepted";
		}
		const threshold = this.ambientThreshold(turn.channelId);
		const count = this.count(
			"SELECT count(*) AS n FROM disca_discord_events WHERE channel = ? AND state = 'ambient' AND actor != 'sibling'",
			turn.channelId,
		);
		if (count < threshold) return "accepted";
		const available = this.config.maxQueue - this.queued;
		if (available < count) {
			this.db
				.prepare("DELETE FROM disca_discord_events WHERE id = ?")
				.run(turn.id);
			return "full";
		}
		// Prefer retaining the human batch to overflowing the queue with non-waking siblings.
		this.db
			.prepare(`UPDATE disca_discord_events SET state = 'done', body = NULL WHERE channel = ? AND state = 'ambient'
      AND actor = 'sibling' AND (unixepoch(json_extract(body, '$.receivedAt')) * 1000 < ? OR seq NOT IN
        (SELECT seq FROM disca_discord_events WHERE channel = ? AND state = 'ambient' AND actor = 'sibling' ORDER BY seq DESC LIMIT ?))`)
			.run(
				turn.channelId,
				Date.now() - this.config.attachmentRetentionDays * 86_400_000,
				turn.channelId,
				available - count,
			);
		this.db
			.prepare(
				"UPDATE disca_discord_events SET state = 'queued', batch = ? WHERE channel = ? AND state = 'ambient'",
			)
			.run(turn.id, turn.channelId);
		this.db
			.prepare("DELETE FROM disca_discord_buckets WHERE channel = ?")
			.run(turn.channelId);
		return "accepted";
	}

	stageCatchUp(turn: DiscordInboundTurn): void {
		this.db
			.prepare("INSERT OR IGNORE INTO disca_discord_catchup VALUES (?)")
			.run(turn.channelId);
		const sibling = turn.actor === "sibling";
		const trigger: DiscordInboundTurn = {
			...turn,
			cause: "ambient",
			actor: sibling ? "sibling" : "participant",
		};
		this.db
			.prepare(
				"INSERT INTO disca_discord_events (id,channel,cause,state,actor,body) VALUES (?,?,?,?,?,?)",
			)
			.run(
				turn.id,
				turn.channelId,
				turn.cause,
				sibling ? "done" : "catchup",
				trigger.actor,
				sibling ? null : JSON.stringify(trigger),
			);
	}

	finishCatchUp(channelId: string): void {
		const first = this.db
			.prepare(`SELECT id, cause FROM disca_discord_events WHERE channel = ? AND state = 'catchup'
      ORDER BY CASE cause WHEN 'directed' THEN 0 ELSE 1 END, seq LIMIT 1`)
			.get(channelId);
		if (first) {
			const count = this.count(
				`SELECT count(*) AS n FROM disca_discord_events WHERE channel = ?
        AND state IN ('catchup', 'ambient') AND actor != 'sibling'`,
				channelId,
			);
			if (
				first["cause"] === "directed" ||
				count >= this.ambientThreshold(channelId)
			) {
				this.db
					.prepare(
						"UPDATE disca_discord_events SET state = 'queued', cause = 'ambient', batch = 'catchup' WHERE id = ?",
					)
					.run(requiredString(first["id"]));
				this.db
					.prepare(`UPDATE disca_discord_events SET state = 'done', body = NULL WHERE channel = ?
          AND state IN ('catchup', 'ambient')`)
					.run(channelId);
				this.db
					.prepare("DELETE FROM disca_discord_buckets WHERE channel = ?")
					.run(channelId);
			} else {
				this.db
					.prepare(
						"UPDATE disca_discord_events SET state = 'ambient' WHERE channel = ? AND state = 'catchup'",
					)
					.run(channelId);
			}
		}
		this.db
			.prepare("DELETE FROM disca_discord_catchup WHERE channel = ?")
			.run(channelId);
	}

	legacyTriggers(): DiscordInboundTurn[] | undefined {
		const rows = this.queuedRows();
		const first = rows[0];
		if (!first) return undefined;
		const differentBatch = rows.findIndex(
			(row) =>
				row["channel"] !== first["channel"] ||
				row["cause"] !== first["cause"] ||
				row["batch"] !== first["batch"],
		);
		const batchRows = differentBatch < 0 ? rows : rows.slice(0, differentBatch);
		return batchRows.map((row) => decodeTurn(row["body"]));
	}

	sessionTriggers(
		now: number,
		processing: ReadonlySet<string>,
		lastActivity: (channelId: string) => number | undefined,
	): { triggers?: DiscordInboundTurn[]; readyAt?: number } {
		const rows = this.queuedRows();
		let readyAt: number | undefined;
		for (const row of rows) {
			const channelId = requiredString(row["channel"]);
			if (processing.has(channelId)) continue;
			const lastInbound = lastActivity(channelId);
			if (lastInbound !== undefined && lastInbound + ADMISSION_IDLE_MS > now) {
				readyAt = Math.min(
					readyAt ?? Infinity,
					lastInbound + ADMISSION_IDLE_MS,
				);
				continue;
			}
			const triggers = rows.filter(
				(candidate) =>
					candidate["channel"] === channelId &&
					candidate["cause"] === row["cause"],
			);
			// A directed wake covers any older ordinary activity without transferring its authority.
			if (row["cause"] === "directed") {
				const catchUp = this.db
					.prepare(`SELECT id, channel, cause, batch, body FROM disca_discord_events
          WHERE channel = ? AND state = 'queued' AND batch = 'catchup' ORDER BY seq`)
					.all(channelId);
				triggers.push(...catchUp);
				this.db
					.prepare(`UPDATE disca_discord_events SET state = 'done', body = NULL
          WHERE channel = ? AND state = 'queued' AND cause = 'ambient' AND batch IS NOT 'catchup'`)
					.run(channelId);
			}
			return {
				triggers: triggers.map((trigger) => decodeTurn(trigger["body"])),
			};
		}
		return readyAt === undefined ? {} : { readyAt };
	}

	activate(requestId: string, turns: readonly DiscordInboundTurn[]): void {
		for (const turn of turns) {
			this.db
				.prepare(
					"UPDATE disca_discord_events SET state = 'active', batch = ? WHERE id = ?",
				)
				.run(requestId, turn.id);
		}
	}

	settle(
		requestId: string,
		state: "done" | "discarded" | "missed" | "missed_no_model",
	): void {
		this.db
			.prepare(
				"UPDATE disca_discord_events SET state = ?, body = NULL WHERE state = 'active' AND batch = ?",
			)
			.run(state, requestId);
	}

	/** An edit can revoke a post, never grant one or rewrite the running prompt. */
	revokeOwnerPost(messageId: string, unchangedText?: string): boolean {
		return (
			this.db
				.prepare(`UPDATE disca_discord_events
			SET body = json_remove(body, '$.ownerDmText')
			WHERE id = ? AND json_extract(body, '$.ownerDmText') IS NOT NULL
			AND json_extract(body, '$.ownerDmText') IS NOT ?`)
				.run(messageId, unchangedText ?? null).changes > 0
		);
	}

	recordDeletion(messageId: string): void {
		this.db
			.prepare("INSERT OR IGNORE INTO disca_discord_deleted VALUES (?)")
			.run(messageId);
	}

	removePending(messageId: string): boolean {
		return (
			this.db
				.prepare(`UPDATE disca_discord_events SET state = 'done', body = NULL WHERE state IN ('ambient','queued','catchup')
      AND (id = ? OR json_extract(body, '$.replyToMessageId') = ?)`)
				.run(messageId, messageId).changes > 0
		);
	}

	revisePending(
		messageId: string,
		update: (turn: DiscordInboundTurn) => void,
	): boolean {
		const pending = this.db
			.prepare(`SELECT id, body FROM disca_discord_events WHERE state IN ('ambient', 'queued', 'catchup')
      AND (id = ? OR json_extract(disca_discord_events.body, '$.reply.parentId') = ? OR EXISTS (SELECT 1 FROM json_each(disca_discord_events.body, '$.context')
        WHERE json_extract(value, '$.messageId') = ? OR json_extract(value, '$.reply.parentId') = ?))`)
			.all(messageId, messageId, messageId, messageId);
		for (const row of pending) {
			const turn = decodeTurn(row["body"]);
			update(turn);
			this.db
				.prepare("UPDATE disca_discord_events SET body = ? WHERE id = ?")
				.run(JSON.stringify(turn), requiredString(row["id"]));
		}
		return pending.length > 0;
	}

	isDeleted(messageId: string): boolean {
		return (
			this.db
				.prepare("SELECT 1 FROM disca_discord_deleted WHERE message = ?")
				.get(messageId) !== undefined
		);
	}

	private count(sql: string, ...params: string[]): number {
		const n = this.db.prepare(sql).get(...params)?.["n"];
		if (typeof n !== "number") throw new Error("Missing Discord inbox count.");
		return n;
	}

	private queuedRows() {
		return this.db
			.prepare(`SELECT id, channel, cause, batch, body FROM disca_discord_events AS event WHERE state = 'queued'
      AND NOT EXISTS (SELECT 1 FROM disca_discord_catchup WHERE channel = event.channel)
      ORDER BY CASE cause WHEN 'directed' THEN 0 ELSE 1 END, seq LIMIT ?`)
			.all(this.config.maxQueue);
	}
}

function requiredString(value: unknown): string {
	if (typeof value !== "string")
		throw new Error("Invalid persisted Discord route or turn.");
	return value;
}

function decodeTurn(value: unknown): DiscordInboundTurn {
	// Bodies are written only by the typed enqueue boundary and updated via SQLite JSON operators.
	return JSON.parse(requiredString(value)) as DiscordInboundTurn;
}
