import { randomUUID } from "node:crypto";
import { chmodSync, closeSync, fchmodSync, mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import type { Link } from "./types.ts";
import { WakeWords } from "../shared/wake-words.ts";

export const MAX_LINKS = 20;

export class InvalidLabel extends Error {}
export class LinkLimitError extends Error {}
export class SlotOccupied extends Error {}

export function parseLabel(value?: string | null): string | null {
	if (value == null) return null;
	// Preserve Python casefold for non-ASCII letters that fold into the label alphabet.
	const label = value
		.trim()
		.toLowerCase()
		.replace(/[ßſﬀ-ﬆ]/g, (c) => c.toUpperCase().toLowerCase());
	if (!label)
		throw new InvalidLabel(
			"Omit the label to save the default link. A blank label is not allowed.",
		);
	if (label === "default")
		throw new InvalidLabel(
			'The label "default" is reserved for the unlabeled link.',
		);
	if (label.length > 32 || !/^[a-z0-9](?:[a-z0-9_-]*[a-z0-9])?$/.test(label)) {
		throw new InvalidLabel(
			"Labels must start and end with a letter or number and may contain hyphens and underscores.",
		);
	}
	return label;
}

function validateUser(userId: string): void {
	if (typeof userId !== "string" || !/^\d+$/.test(userId)) {
		throw new Error("Discord user id must be a numeric string.");
	}
}

export function openDatabase(path: string): DatabaseSync {
	// Configs may contain keys. Set permissions before SQLite creates any sidecars.
	if (path !== ":memory:") {
		mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
		const fd = openSync(path, "a+", 0o600);
		try {
			fchmodSync(fd, 0o600);
		} finally {
			closeSync(fd);
		}
		for (const suffix of ["-wal", "-shm", "-journal"]) {
			try {
				chmodSync(path + suffix, 0o600);
			} catch (error) {
				if (
					!(
						error instanceof Error &&
						"code" in error &&
						error.code === "ENOENT"
					)
				)
					throw error;
			}
		}
	}
	const db = new DatabaseSync(path);
	try {
		db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;");
		return db;
	} catch (error) {
		db.close();
		throw error;
	}
}

export function storedDate(value: string): Date {
	const date = new Date(
		/(?:Z|[+-]\d\d:\d\d)$/.test(value) ? value : value + "Z",
	);
	if (!Number.isFinite(date.getTime()))
		throw new Error("Invalid SQLite timestamp");
	return date;
}

function toLink(row: Record<string, SQLOutputValue>): Link {
	const raw: unknown = JSON.parse(String(row.config_json));
	const entries =
		raw && typeof raw === "object" && !Array.isArray(raw)
			? Object.entries(raw)
			: [];
	return {
		discordUserId: String(row.discord_user_id),
		label: row.label ? String(row.label) : null,
		connectorType: String(row.connector_type),
		config: Object.fromEntries(
			entries.map(([key, value]) => [key, String(value)]),
		),
		createdAt: storedDate(String(row.created_at)),
		id: String(row.link_id),
	};
}

function newId(): string {
	return randomUUID().replaceAll("-", "");
}

export function writeTransaction<T>(db: DatabaseSync, change: () => T): T {
	// Commands capturing removed links own the outer transaction.
	if (db.isTransaction) return change();
	db.exec("BEGIN IMMEDIATE");
	try {
		const result = change();
		db.exec("COMMIT");
		return result;
	} catch (error) {
		if (db.isTransaction) db.exec("ROLLBACK");
		throw error;
	}
}

export class Registry {
	readonly wakeWords: WakeWords;
	readonly #db: DatabaseSync;
	readonly #clock: () => Date;

	constructor(db: DatabaseSync, clock: () => Date = () => new Date()) {
		this.#db = db;
		this.wakeWords = new WakeWords(db);
		this.#clock = clock;
		writeTransaction(db, () => {
			db.exec(`
        CREATE TABLE IF NOT EXISTS pairings (
          id TEXT PRIMARY KEY, discord_user_id TEXT NOT NULL, label TEXT NOT NULL,
          expires REAL NOT NULL, UNIQUE(discord_user_id, label)
        );
        CREATE TABLE IF NOT EXISTS links (
          discord_user_id TEXT NOT NULL, label TEXT NOT NULL, connector_type TEXT NOT NULL,
          config_json TEXT NOT NULL, created_at TEXT NOT NULL, link_id TEXT,
          PRIMARY KEY (discord_user_id, label)
        );
      `);
			if (
				!db
					.prepare("PRAGMA table_info(links)")
					.all()
					.some((row) => row.name === "link_id")
			) {
				db.exec("ALTER TABLE links ADD COLUMN link_id TEXT");
			}
			db.exec(`
        UPDATE links SET link_id = lower(hex(randomblob(16))) WHERE link_id IS NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS links_id ON links (link_id);
      `);
		});
	}

	removedLinks<T>(
		userId: string,
		change: () => T,
	): { result: T; removed: Link[] } {
		return writeTransaction(this.#db, () => {
			const before = this.listLinks(userId);
			const result = change();
			const remaining = new Set(this.listLinks(userId).map((link) => link.id));
			return {
				result,
				removed: before.filter((link) => !remaining.has(link.id)),
			};
		});
	}

	upsert(
		userId: string,
		label: string | null,
		connectorType: string,
		config: Record<string, string>,
	): "created" | "updated" {
		return writeTransaction(this.#db, () => {
			const links = this.listLinks(userId);
			const existing = links.find((link) => link.label === label);
			if (!existing && links.length >= MAX_LINKS) {
				throw new LinkLimitError(
					`You can save ${MAX_LINKS} links. Disconnect one before adding another.`,
				);
			}
			// Compare values, not Python vs JS JSON formatting: a no-op must preserve grants.
			const same =
				existing?.connectorType === connectorType &&
				isDeepStrictEqual(existing.config, { ...config });
			if (existing && !same) this.wakeWords.revoke(existing.id);
			const key = label ?? "";
			this.#db
				.prepare(`
        INSERT INTO links (discord_user_id, label, connector_type, config_json, created_at, link_id)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(discord_user_id, label) DO UPDATE SET
          connector_type = excluded.connector_type, config_json = excluded.config_json, link_id = excluded.link_id
      `)
				.run(
					userId,
					key,
					connectorType,
					JSON.stringify(config),
					this.#clock().toISOString(),
					same ? existing.id : newId(),
				);
			this.#cancelSlot(userId, key);
			return existing ? "updated" : "created";
		});
	}

	reservePairing(userId: string, label: string | null, ttl: number): string {
		validateUser(userId);
		const key = parseLabel(label) ?? "";
		return writeTransaction(this.#db, () => {
			const now = this.#clock().getTime() / 1000;
			this.#db.prepare("DELETE FROM pairings WHERE expires <= ?").run(now);
			if (
				this.#db
					.prepare("SELECT 1 FROM links WHERE discord_user_id=? AND label=?")
					.get(userId, key)
			) {
				throw new SlotOccupied(
					"Already linked. Choose another label or disconnect that link first.",
				);
			}
			this.#cancelSlot(userId, key);
			const pending = this.#db
				.prepare("SELECT COUNT(*) AS n FROM pairings WHERE discord_user_id=?")
				.get(userId);
			if (Number(pending?.n) + this.#count(userId) >= MAX_LINKS) {
				throw new LinkLimitError(
					"Too many links or pending codes. Disconnect one or wait for expiry.",
				);
			}
			const id = newId();
			this.#db
				.prepare("INSERT INTO pairings VALUES (?,?,?,?)")
				.run(id, userId, key, now + ttl);
			return id;
		});
	}

	pairingPending(id: string): boolean {
		return !!this.#db
			.prepare("SELECT 1 FROM pairings WHERE id=? AND expires>?")
			.get(id, this.#clock().getTime() / 1000);
	}

	cancelPairing(id: string): void {
		this.#db.prepare("DELETE FROM pairings WHERE id=?").run(id);
	}

	activatePairing(id: string, connectorType: string): boolean {
		return writeTransaction(this.#db, () => {
			const row = this.#db
				.prepare(
					"DELETE FROM pairings WHERE id=? RETURNING discord_user_id, label, expires",
				)
				.get(id);
			if (!row) {
				return !!this.#db
					.prepare("SELECT 1 FROM links WHERE link_id=? AND connector_type=?")
					.get(id, connectorType);
			}
			const now = this.#clock();
			if (now.getTime() / 1000 >= Number(row.expires)) return false;
			const userId = String(row.discord_user_id);
			if (this.#count(userId) >= MAX_LINKS) throw new LinkLimitError();
			const config = { pairing_id: id, discord_user_id: userId };
			const result = this.#db
				.prepare(`
        INSERT INTO links(discord_user_id,label,connector_type,config_json,created_at,link_id)
        VALUES (?,?,?,?,?,?) ON CONFLICT(discord_user_id,label) DO NOTHING
      `)
				.run(
					userId,
					row.label,
					connectorType,
					JSON.stringify(config),
					now.toISOString(),
					id,
				);
			if (!result.changes) throw new SlotOccupied();
			return true;
		});
	}

	#count(userId: string): number {
		return Number(
			this.#db
				.prepare("SELECT COUNT(*) AS n FROM links WHERE discord_user_id=?")
				.get(userId)?.n,
		);
	}

	listLinks(userId: string): Link[] {
		validateUser(userId);
		return this.#db
			.prepare(
				"SELECT * FROM links WHERE discord_user_id=? ORDER BY created_at, label",
			)
			.all(userId)
			.map(toLink);
	}

	findLink(id: string): Link | null {
		const row = this.#db.prepare("SELECT * FROM links WHERE link_id=?").get(id);
		return row ? toLink(row) : null;
	}

	#cancelSlot(userId: string, label: string): number {
		return Number(
			this.#db
				.prepare("DELETE FROM pairings WHERE discord_user_id=? AND label=?")
				.run(userId, label).changes,
		);
	}

	deleteLabel(userId: string, label: string): boolean {
		validateUser(userId);
		return writeTransaction(this.#db, () => {
			const link = this.#db
				.prepare(
					"DELETE FROM links WHERE discord_user_id=? AND label=? RETURNING link_id",
				)
				.get(userId, label);
			if (link) this.wakeWords.revoke(String(link.link_id));
			return this.#cancelSlot(userId, label) > 0 || !!link;
		});
	}

	deleteDefault(userId: string): boolean {
		return this.deleteLabel(userId, "");
	}

	deleteAll(userId: string): number {
		validateUser(userId);
		return writeTransaction(this.#db, () => {
			const links = this.#db
				.prepare("DELETE FROM links WHERE discord_user_id=? RETURNING link_id")
				.all(userId);
			for (const link of links) this.wakeWords.revoke(String(link.link_id));
			const pending = this.#db
				.prepare("DELETE FROM pairings WHERE discord_user_id=?")
				.run(userId);
			return links.length + Number(pending.changes);
		});
	}
}
