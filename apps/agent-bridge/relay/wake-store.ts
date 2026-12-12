import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { WakeWords } from "../shared/wake-words.ts";
import { stateDir } from "./whatsapp.ts";
import { now, object, transaction, type Data } from "./protocol.ts";

export function wakeStore() {
	mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
	const db = new DatabaseSync(join(stateDir(), "wakes.sqlite"));
	db.exec(
		"PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON; PRAGMA synchronous=FULL;",
	);
	db.exec(
		"CREATE TABLE IF NOT EXISTS latest_dot(singleton INTEGER PRIMARY KEY, chat TEXT, expires INTEGER)",
	);
	return { db, words: new WakeWords(db) };
}

export class PendingWakes {
	readonly db: DatabaseSync;
	constructor(db: DatabaseSync) {
		this.db = db;
		db.exec(`CREATE TABLE IF NOT EXISTS handoffs(
			id TEXT PRIMARY KEY, payload TEXT, expires INTEGER NOT NULL, retry INTEGER NOT NULL
		)`);
	}

	add(id: string, payload: Data, stamp: string) {
		const stampSeconds = Math.floor(Date.parse(stamp) / 1000);
		transaction(this.db, () => {
			const inserted = this.db
				.prepare("INSERT OR IGNORE INTO handoffs VALUES(?,?,?,0)")
				.run(id, JSON.stringify(payload), stampSeconds + 300).changes;
			if (inserted && payload.agent === "dot")
				this.db
					.prepare("INSERT OR REPLACE INTO latest_dot VALUES(1,?,?)")
					.run(String(payload.chat_jid), stampSeconds + 1800);
		});
	}

	next() {
		const time = now();
		this.db.prepare("DELETE FROM handoffs WHERE expires<?").run(time);
		const row = this.db
			.prepare(
				"SELECT id,payload FROM handoffs WHERE payload IS NOT NULL AND retry<=? ORDER BY retry,rowid LIMIT 1",
			)
			.get(time);
		if (!row) return;
		const id = String(row.id);
		// Leave the original wake durable across a crash or ambiguous loopback timeout.
		this.db
			.prepare("UPDATE handoffs SET retry=? WHERE id=?")
			.run(time + 15, id);
		return { id, payload: object(JSON.parse(String(row.payload))) };
	}

	finish(id: string) {
		this.db.prepare("UPDATE handoffs SET payload=NULL WHERE id=?").run(id);
	}
}
