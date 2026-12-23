import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { DiscordDeliveryResult } from "./send-schema.ts";
import {
	DiscordDeliveryFailure,
	type DiscordDeliveryEffect,
} from "./delivery-contract.ts";
import { retryDiscordWrite } from "../state/state-write.ts";

type Sender = (
	nonce: string,
	confirm: (effect: DiscordDeliveryEffect) => Promise<void>,
) => Promise<DiscordDeliveryResult>;

class DiscordUnresolvedDelivery extends Error {
	readonly key: string;

	constructor(key: string, effects: string, cause?: unknown) {
		super(
			`Discord send outcome is uncertain (${key}); check Discord before continuing. Confirmed effects: ${effects}.`,
			{ cause },
		);
		this.key = key;
	}
}

export function isUncertainDiscordDelivery(error: unknown): boolean {
	return (
		error instanceof DiscordUnresolvedDelivery ||
		(error instanceof DiscordDeliveryFailure && error.uncertain)
	);
}

/** A committed start is an uncertainty fence, not an outbox to be retried. */
export class DiscordReceipts {
	private readonly db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
		// Also usable with a standalone in-memory or temporary ledger.
		if (
			!db
				.prepare(
					"SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'disca_discord_deliveries'",
				)
				.get()
		) {
			DiscordReceipts.create(db);
		}
	}

	static create(db: DatabaseSync): void {
		db.exec(`CREATE TABLE IF NOT EXISTS disca_discord_deliveries (
      key TEXT PRIMARY KEY, state TEXT NOT NULL, effects TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX IF NOT EXISTS disca_discord_deliveries_open ON disca_discord_deliveries (state, key)
      WHERE state IN ('started', 'uncertain');`);
	}

	uncertain(): number {
		const row = this.db
			.prepare(
				"SELECT count(*) AS n FROM disca_discord_deliveries WHERE state IN ('started', 'uncertain')",
			)
			.get();
		return Number(row?.["n"] ?? 0);
	}

	uncertainKeys(): string[] {
		return this.db
			.prepare(
				"SELECT key FROM disca_discord_deliveries WHERE state IN ('started', 'uncertain') ORDER BY key LIMIT 20",
			)
			.all()
			.map((row) => String(row["key"]));
	}

	assertNoUnresolvedSend(requestId: string): void {
		const prefix = `${requestId}:`;
		const pending = this.db
			.prepare(`SELECT key, effects FROM disca_discord_deliveries
      WHERE key >= ? AND key < ? AND state IN ('started', 'uncertain') ORDER BY key LIMIT 1`)
			.get(prefix, `${requestId};`);
		if (typeof pending?.["key"] === "string") {
			throw new DiscordUnresolvedDelivery(
				pending["key"],
				String(pending["effects"]),
			);
		}
	}

	/** Operator verified or abandoned this effect. Its receipt stays fenced and cannot be replayed. */
	acknowledge(key: string): boolean {
		return (
			this.db
				.prepare(
					"UPDATE disca_discord_deliveries SET state = 'acknowledged' WHERE key = ? AND state IN ('started', 'uncertain')",
				)
				.run(key).changes > 0
		);
	}

	async deliver(
		key: string,
		send: Sender,
		signal?: AbortSignal,
	): Promise<DiscordDeliveryResult | undefined> {
		const started = await retryDiscordWrite(() => {
			signal?.throwIfAborted();
			return this.db
				.prepare(
					"INSERT OR IGNORE INTO disca_discord_deliveries (key, state) VALUES (?, 'started')",
				)
				.run(key);
		});
		if (started.changes === 0) {
			const row = this.db
				.prepare(
					"SELECT state, effects FROM disca_discord_deliveries WHERE key = ?",
				)
				.get(key);
			if (row?.["state"] === "started" || row?.["state"] === "uncertain") {
				throw new DiscordUnresolvedDelivery(key, String(row["effects"]));
			}
			return undefined;
		}
		if (signal?.aborted) {
			// Only this branch proves no send was attempted after the fence committed.
			await retryDiscordWrite(() =>
				this.db
					.prepare("DELETE FROM disca_discord_deliveries WHERE key = ?")
					.run(key),
			);
			signal.throwIfAborted();
		}
		const effects: string[] = [];
		const nonce = createHash("sha256").update(key).digest("hex").slice(0, 24);
		let result: DiscordDeliveryResult;
		try {
			result = await send(nonce, async (effect) => {
				effects.push(
					effect.kind === "message"
						? `message ${effect.id}`
						: `reaction on ${effect.messageId}`,
				);
				try {
					const confirmed = JSON.stringify(effects);
					await retryDiscordWrite(() =>
						this.db
							.prepare(
								"UPDATE disca_discord_deliveries SET effects = ? WHERE key = ?",
							)
							.run(confirmed, key),
					);
				} catch (cause) {
					throw new DiscordUnresolvedDelivery(
						key,
						JSON.stringify(effects),
						cause,
					);
				}
			});
		} catch (error) {
			try {
				const state = isUncertainDiscordDelivery(error)
					? "uncertain"
					: "failed";
				await retryDiscordWrite(() =>
					this.db
						.prepare(
							"UPDATE disca_discord_deliveries SET state = ? WHERE key = ?",
						)
						.run(state, key),
				);
			} catch (cause) {
				throw new DiscordUnresolvedDelivery(
					key,
					JSON.stringify(effects),
					cause,
				);
			}
			throw error;
		}
		try {
			await retryDiscordWrite(() =>
				this.db
					.prepare(
						"UPDATE disca_discord_deliveries SET state = 'confirmed' WHERE key = ?",
					)
					.run(key),
			);
		} catch (cause) {
			// A REST confirmation cannot be reversed into a known failure by a local receipt write error.
			throw new DiscordUnresolvedDelivery(key, JSON.stringify(effects), cause);
		}
		return result;
	}
}
