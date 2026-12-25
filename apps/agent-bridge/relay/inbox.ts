import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { deliver, type Subscription, target, verify } from "./delivery.ts";
import { type Data, field, now, type Result, transaction } from "./protocol.ts";

export interface Connector {
	event: "discord.mention" | "whatsapp.wake";
	retention: number;
	ingest(
		data: Data,
	): { id: string; text: string; target: string; stamp: string } | null;
	eligible(target: string): boolean;
	validText(text: string): boolean;
	send(target: string, text: string): Promise<boolean>;
}

type Inbox =
	| Connector
	| {
			event:
				| "github.issue_opened"
				| "github.issue_comment_created"
				| "herdr.activity"
				| "roam.activity";
			ingest(data: Data): { id: string; stamp: string; payload?: Data } | null;
	  };

const schema = `
	PRAGMA busy_timeout=5000;
	PRAGMA journal_mode=WAL;
	PRAGMA synchronous=NORMAL;
	PRAGMA foreign_keys=ON;
	CREATE TABLE IF NOT EXISTS principal(owner TEXT PRIMARY KEY);
	CREATE TABLE IF NOT EXISTS subscriptions(
		url TEXT PRIMARY KEY, id TEXT UNIQUE, key BLOB, expires INTEGER,
		verified INTEGER, old_key BLOB, rotate_until INTEGER);
	CREATE TABLE IF NOT EXISTS messages(
		id TEXT PRIMARY KEY, text TEXT, reply TEXT, received INTEGER, reserved INTEGER DEFAULT 0);
	CREATE INDEX IF NOT EXISTS messages_received ON messages(received);
	CREATE TABLE IF NOT EXISTS pending(
		mid TEXT REFERENCES messages(id) ON DELETE CASCADE,
		sid TEXT REFERENCES subscriptions(id) ON DELETE CASCADE,
		stamp TEXT, PRIMARY KEY(mid,sid));
`;

// Existing subscription IDs hash the ASCII-escaped compact JSON tuple.
function subscriptionId(owner: string, url: string, event: string) {
	const identity = JSON.stringify([owner, url, event]).replace(
		/[^\x20-\x7e]/g,
		(c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
	);
	return createHash("sha256").update(identity).digest("hex");
}

const CLEANUP_INTERVAL_MS = 60_000;

interface InboxHandle {
	db: DatabaseSync;
	retention: number | null;
	timer: NodeJS.Timeout | null;
}

const connections = new Map<string, InboxHandle>();

function runCleanup(db: DatabaseSync, time: number, retention: number | null) {
	transaction(db, () => {
		if (retention !== null) {
			db.prepare("DELETE FROM messages WHERE received<=?").run(
				time - retention,
			);
		}
		db.prepare("DELETE FROM subscriptions WHERE expires<=?").run(time);
		db.prepare(
			"UPDATE subscriptions SET old_key=NULL WHERE rotate_until<=? AND old_key IS NOT NULL",
		).run(time);
	});
}

function ensureCleanupTimer(handle: InboxHandle) {
	if (handle.timer) return;
	handle.timer = setInterval(() => {
		try {
			runCleanup(handle.db, now(), handle.retention);
		} catch {
			// Best-effort periodic cleanup; explicit /cleanup remains available.
		}
	}, CLEANUP_INTERVAL_MS);
	handle.timer.unref();
}

export function openInbox(file: string, secureDelete = false): DatabaseSync {
	const existing = connections.get(file);
	if (existing) return existing.db;
	const db = new DatabaseSync(file);
	db.exec(schema);
	if (secureDelete) db.exec("PRAGMA secure_delete=ON");
	const handle: InboxHandle = { db, retention: null, timer: null };
	connections.set(file, handle);
	return db;
}

export function closeInbox(file: string) {
	const handle = connections.get(file);
	if (!handle) return;
	if (handle.timer) clearInterval(handle.timer);
	connections.delete(file);
	handle.db.close();
}

process.once("exit", () => {
	for (const handle of connections.values()) {
		if (handle.timer) clearInterval(handle.timer);
		try {
			handle.db.close();
		} catch {
			// Best-effort cleanup on process exit.
		}
	}
	connections.clear();
});

export async function runInbox(
	file: string,
	connector: Inbox,
	host: string,
	path: string,
	data: Data,
): Promise<Result> {
	const db = openInbox(file, connector.event === "whatsapp.wake");
	const handle = connections.get(file);
	const retention = "retention" in connector ? connector.retention : null;
	if (handle) {
		if (retention !== null) handle.retention = retention;
		ensureCleanupTimer(handle);
	}
	const time = now();
	if (path === "/status") {
		return [
			200,
			{
				subscriptions: db
					.prepare("SELECT count(*) AS n FROM subscriptions WHERE expires>?")
					.get(time)?.n,
			},
		];
	}
	// Notification keys must outlive upstream retries.
	if (path === "/cleanup") {
		runCleanup(db, time, retention);
		return [200, {}];
	}
	switch (path) {
		case "/subscribe":
		case "/unsubscribe":
			return await subscription(db, host, connector.event, path, data, time);
		case "/read":
		case "/reply":
			if (!("send" in connector)) return [404, {}];
			return await message(db, connector, path, data, time);
		case "/ingest":
			return await ingest(db, host, connector, data, time);
		default:
			return [404, {}];
	}
}

async function subscription(
	db: DatabaseSync,
	host: string,
	event: string,
	path: string,
	data: Data,
	time: number,
): Promise<Result> {
	const owner = field(data, "owner"),
		url = field(data, "url");
	const principal = db.prepare("SELECT owner FROM principal").get();
	if (principal && principal.owner !== owner) return [403, {}];
	if (path === "/unsubscribe") {
		db.prepare("DELETE FROM subscriptions WHERE url=?").run(url);
		return [200, {}];
	}
	target(url, host);
	const secret = field(data, "secret");
	const key = Buffer.from(secret.slice(6), "base64");
	if (
		key.length < 24 ||
		key.length > 64 ||
		secret !== "whsec_" + key.toString("base64")
	)
		return [400, {}];
	const existingRow = db
		.prepare("SELECT * FROM subscriptions WHERE url=?")
		.get(url) as unknown as Subscription | undefined;
	const row =
		existingRow && existingRow.expires > time ? existingRow : undefined;
	const id = subscriptionId(owner, url, event);
	let verified = row?.verified ?? 0;
	if (time - verified >= 300) {
		if (!(await verify(host, url, id, key)))
			return [422, { reason: "challenge_failed" }];
		verified = time;
	}
	const rotate = row && !key.equals(row.key);
	const keepOldKey = row && row.rotate_until > time ? row.old_key : null;
	const expires = time + 86400;
	transaction(db, () => {
		db.prepare("INSERT OR IGNORE INTO principal VALUES (?)").run(owner);
		db.prepare(`INSERT INTO subscriptions VALUES (?,?,?,?,?,?,?)
				ON CONFLICT(url) DO UPDATE SET key=excluded.key, expires=excluded.expires,
				verified=excluded.verified, old_key=excluded.old_key, rotate_until=excluded.rotate_until`).run(
			url,
			id,
			key,
			expires,
			verified,
			rotate ? row.key : keepOldKey,
			rotate ? time + 300 : keepOldKey ? (row?.rotate_until ?? 0) : 0,
		);
	});
	return [
		200,
		{
			id,
			refreshBefore: new Date(expires * 1000).toISOString(),
			cursor: null,
			truncated: false,
		},
	];
}

async function ingest(
	db: DatabaseSync,
	host: string,
	connector: Inbox,
	data: Data,
	time: number,
): Promise<Result> {
	let message: {
		id: string;
		stamp: string;
		text: string | null;
		target: string | null;
		payload?: Data;
	};
	if (!("eligible" in connector)) {
		const notification = connector.ingest(data);
		if (!notification) return [202, {}];
		message = { ...notification, text: null, target: null };
	} else {
		const chat = connector.ingest(data);
		if (!chat || !connector.eligible(chat.target)) return [403, {}];
		message = chat;
	}
	if (
		!db.prepare("SELECT 1 FROM subscriptions WHERE expires>? LIMIT 1").get(time)
	)
		return [503, {}];
	const { id, text, target, stamp } = message;
	const activity = connector.event === "herdr.activity";
	transaction(db, () => {
		// A vanished callback must not acknowledge an undelivered Herdr outbox item.
		// Keep its original timestamp on retries while the subscription survives.
		if (activity)
			db.prepare(`DELETE FROM messages WHERE id=? AND received IS NULL
				AND NOT EXISTS (
					SELECT 1 FROM pending JOIN subscriptions ON sid=subscriptions.id
					WHERE mid=? AND subscriptions.expires>?
				)`).run(id, id, time);
		const insert = db
			.prepare(
				"INSERT OR IGNORE INTO messages(id,text,reply,received) VALUES (?,?,?,?)",
			)
			.run(id, text, target, activity ? null : time);
		if (insert.changes)
			db.prepare(
				"INSERT INTO pending SELECT ?,id,? FROM subscriptions WHERE expires>?",
			).run(id, stamp, time);
	});
	const rows = db
		.prepare(
			"SELECT subscriptions.*,stamp FROM pending JOIN subscriptions ON sid=subscriptions.id WHERE mid=? AND subscriptions.expires>?",
		)
		.all(id, time) as unknown as (Subscription & { stamp: string })[];
	const name = connector.event;
	let failed = false;
	for (const row of rows) {
		const event = {
			eventId: name.split(".")[0] + "_" + id,
			name,
			timestamp: row.stamp,
			data: message.payload ?? { id },
			cursor: null,
		};
		const status = await deliver(host, row, event);
		const success = status >= 200 && status < 300;
		if (status === 410)
			db.prepare("DELETE FROM subscriptions WHERE id=?").run(row.id);
		else if (success || (!activity && status === 413))
			transaction(db, () => {
				if (activity)
					db.prepare("UPDATE messages SET received=? WHERE id=?").run(time, id);
				db.prepare("DELETE FROM pending WHERE mid=? AND sid=?").run(id, row.id);
			});
		if (!success) failed = true;
	}
	return [failed ? 502 : 200, {}];
}

async function message(
	db: DatabaseSync,
	connector: Connector,
	path: string,
	data: Data,
	time: number,
): Promise<Result> {
	const id = field(data, "id");
	const row = db
		.prepare("SELECT text,reply,received FROM messages WHERE id=?")
		.get(id);
	if (
		!row ||
		typeof row.reply !== "string" ||
		(typeof row.received === "number" &&
			row.received <= time - connector.retention) ||
		!connector.eligible(row.reply)
	)
		return [404, {}];
	if (path === "/read") return [200, { id, text: row.text }];
	const text = field(data, "text");
	if (!text.trim() || !connector.validText(text)) return [400, {}];
	// Commit before sending: a timeout cannot distinguish failure from delivery.
	const reserved = db
		.prepare("UPDATE messages SET reserved=1 WHERE id=? AND reserved=0")
		.run(id);
	if (!reserved.changes) return [409, {}];
	return (await connector.send(row.reply, text))
		? [200, { ok: true }]
		: [502, {}];
}
