import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { writeTransaction } from "./registry.ts";

export function isRequestId(id: unknown): id is string {
	return typeof id === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(id);
}

// Existing SQLite claims use Python json.dumps: comma-space separators and ASCII escapes per UTF-16 unit.
export function payloadHash(values: readonly (string | null)[]): string {
	const json =
		"[" + values.map((value) => JSON.stringify(value)).join(", ") + "]";
	return createHash("sha256")
		.update(
			json.replace(
				/[\x7f-\uffff]/g,
				(unit) => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0"),
			),
		)
		.digest("hex");
}

interface RoomPostKey {
	tokenHash: string;
	room: string;
	requestId: string;
}

export interface RoomReceipt {
	id: string;
	url: string;
}

export const Reservation = {
	RESERVED: "reserved",
	RETRYABLE: "retryable",
	UNRESOLVED: "unresolved",
	MISMATCH: "mismatch",
} as const;
export type Reservation = (typeof Reservation)[keyof typeof Reservation];

export class RoomPostStore {
	readonly #db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.#db = db;
		db.exec(`
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS room_posts (
        token_hash TEXT NOT NULL, room TEXT NOT NULL, request_id TEXT NOT NULL,
        payload_hash TEXT NOT NULL, message_id TEXT, url TEXT,
        retryable INTEGER NOT NULL DEFAULT 0,
        CHECK ((message_id IS NULL) = (url IS NULL)),
        CHECK (retryable = 0 OR message_id IS NULL),
        PRIMARY KEY (token_hash, room, request_id)
      );
    `);
	}

	reserve(key: RoomPostKey, payloadHash: string): Reservation | RoomReceipt {
		// Only a known pre-send failure can release a claim. Unknown sends stay sealed.
		return writeTransaction(this.#db, () => {
			const current = this.lookup(key, payloadHash);
			if (current === null) {
				this.#db
					.prepare(`
          INSERT INTO room_posts (token_hash, room, request_id, payload_hash)
          VALUES (?, ?, ?, ?)
        `)
					.run(key.tokenHash, key.room, key.requestId, payloadHash);
			} else if (current === Reservation.RETRYABLE) {
				this.#db
					.prepare(`
          UPDATE room_posts SET retryable = 0 WHERE token_hash = ? AND room = ? AND request_id = ?
        `)
					.run(key.tokenHash, key.room, key.requestId);
			} else {
				return current;
			}
			return Reservation.RESERVED;
		});
	}

	lookup(
		key: RoomPostKey,
		payloadHash: string,
	): Reservation | RoomReceipt | null {
		const row = this.#db
			.prepare(`
      SELECT payload_hash, message_id, url, retryable FROM room_posts
      WHERE token_hash = ? AND room = ? AND request_id = ?
    `)
			.get(key.tokenHash, key.room, key.requestId);
		if (!row) return null;
		if (row.payload_hash !== payloadHash) return Reservation.MISMATCH;
		if (row.retryable) return Reservation.RETRYABLE;
		if (row.message_id === null) return Reservation.UNRESOLVED;
		return { id: String(row.message_id), url: String(row.url) };
	}

	allowRetry(key: RoomPostKey): void {
		this.#db
			.prepare(`
      UPDATE room_posts SET retryable = 1
      WHERE token_hash = ? AND room = ? AND request_id = ? AND message_id IS NULL
    `)
			.run(key.tokenHash, key.room, key.requestId);
	}

	complete(key: RoomPostKey, receipt: RoomReceipt): void {
		const result = this.#db
			.prepare(`
      UPDATE room_posts SET message_id = ?, url = ?
      WHERE token_hash = ? AND room = ? AND request_id = ? AND message_id IS NULL
    `)
			.run(receipt.id, receipt.url, key.tokenHash, key.room, key.requestId);
		if (result.changes !== 1)
			throw new Error("room post reservation is missing");
	}
}
