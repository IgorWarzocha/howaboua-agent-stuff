// Roam 1.12 local runner only. Never enumerate the workers directory: the caller supplies
// one session from the opted-in owner’s inventory. No source paths, statements, or entry payloads cross the remote.
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";
import { pathToFileURL } from "node:url";
import type {
	ConversationRecord,
	EntryRecord,
} from "@earendil-works/pi-roam/v1/worker";
import { initialCarry, type Bookmark } from "./metrics.ts";
import { ledgerOf, scan } from "./scan.ts";

import type { Progress } from "./totals.ts";

type Row = Record<string, SQLOutputValue>;
const PAGE_SIZE = 32;
const owner = "pi.harness.durable";
function requireShape(test: unknown): asserts test {
	if (!test) throw new Error("Unsupported session store");
}

function verify(db: DatabaseSync) {
	const meta = db
		.prepare(
			"SELECT version,last_seq FROM chord_store_schema s JOIN chord_meta m USING(singleton) WHERE singleton=1",
		)
		.get();
	requireShape(meta?.["version"] === 4 && typeof meta["last_seq"] === "number");
	// Chord records a fingerprint over the columns, key and indexes at declaration.
	const table = db.prepare("SELECT definition FROM chord_tables WHERE name=?");
	for (const [name, fingerprint] of [
		["entries", "850d7550058d07c9"],
		["conversations", "1fc99af4a75bcba7"],
	]) {
		const value = table.get(owner + ":" + name)?.["definition"];
		requireShape(typeof value === "string");
		const def = JSON.parse(value);
		requireShape(
			def.state === "ready" &&
				def.version === 1 &&
				def.fingerprint === fingerprint,
		);
	}
	return meta["last_seq"];
}

function record(row: Row) {
	requireShape(
		row["$v"] === 1 &&
			row["record$v"] === 1 &&
			typeof row["record"] === "string",
	);
	const value = JSON.parse(row["record"]);
	requireShape(
		value.id === row["id"] && Number.isSafeInteger(value.id) && value.id > 0,
	);
	return value;
}

function entry(row: Row, conversation: number): EntryRecord {
	const value = record(row);
	requireShape(
		value.conversationId === conversation && typeof value.kind === "string",
	);
	return value;
}

// UsageDoc v1 checkpoints every write, never treating a delta as a full ledger.
function usage(db: DatabaseSync, conversation: number) {
	const row = db
		.prepare(`SELECT d.version,r.kind,r.version AS revision,
 CASE WHEN length(CAST(r.content AS BLOB))<=1048576 THEN r.content END AS content
 FROM chord_documents d JOIN chord_revisions r ON r.document_id=d.id
 WHERE d.owner=? AND d.namespace=? AND d.kind='pi.usage' AND d.key='' AND d.retired_at IS NULL
 ORDER BY r.seq DESC LIMIT 1`)
		.get(owner, "conversation:" + conversation);
	if (!row) return null;
	requireShape(
		row["version"] === 1 &&
			row["revision"] === 1 &&
			row["kind"] === "base" &&
			typeof row["content"] === "string",
	);
	return ledgerOf(JSON.parse(row["content"]));
}

const columns =
	'id,"$v","record$v", CASE WHEN length(CAST(record AS BLOB))<=4194304 THEN record END AS record';
const entries = '"pi.harness.durable:entries"';
function page(
	db: DatabaseSync,
	conversation: ConversationRecord,
	bookmark: Bookmark,
	person: string,
) {
	const id = conversation.id;
	const rows = db
		.prepare(`SELECT ${columns} FROM ${entries} INDEXED BY "pi.harness.durable:entries:by_conversation"
 WHERE conversation_id=? AND id>? ORDER BY id LIMIT ?`)
		.iterate(id, bookmark.through, PAGE_SIZE + 1);
	const batch: EntryRecord[] = [];
	let bytes = 0,
		complete = true;
	for (const row of rows) {
		if (batch.length === PAGE_SIZE || bytes >= 4194304) {
			complete = false;
			break;
		}
		const item = entry(row, id);
		bytes += String(row["record"]).length;
		batch.push(item);
	}
	const prior = bookmark.context.previous;
	const previous =
		prior && batch.length
			? db
					.prepare(
						`SELECT ${columns} FROM ${entries} WHERE id=? AND conversation_id=?`,
					)
					.get(prior, id)
			: undefined;
	return scan(
		conversation,
		bookmark,
		batch,
		previous ? entry(previous, id) : undefined,
		complete,
		complete ? usage(db, id) : null,
		person,
	);
}

export function readPage(
	root: string,
	session: string,
	state: Progress,
	person: string,
) {
	requireShape(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(session));
	const workers = join(root, "workers"),
		folder = join(workers, session);
	const file = join(folder, "store.sqlite");
	requireShape(
		lstatSync(workers).isDirectory() && lstatSync(folder).isDirectory(),
	);
	const before = lstatSync(file, { bigint: true });
	requireShape(before.isFile() && before.nlink === 1n);
	const wal = () => lstatSync(file + "-wal", { throwIfNoEntry: false });
	const shm = () => lstatSync(file + "-shm", { throwIfNoEntry: false });
	const log = wal(),
		shared = shm();
	// A normal SQLite read-only open creates sidecars on a dormant WAL database.
	// Use immutable only for a closed snapshot; reject it if a writer appeared during the read.
	const closed = !log && !shared;
	requireShape(
		closed ||
			(log?.isFile() &&
				shared?.isFile() &&
				log.nlink === 1 &&
				shared.nlink === 1),
	);
	const uri = pathToFileURL(file);
	uri.search = closed ? "mode=ro&immutable=1" : "mode=ro";
	const db = new DatabaseSync(uri.href, { readOnly: true, timeout: 0 });
	try {
		db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN");
		const seq = verify(db);
		if (seq < Math.max(state.seq, state.start))
			return { seq, reset: true } as const;
		if (seq === state.seq && state.next === 0)
			return { seq, unchanged: true } as const;
		const row = db
			.prepare(
				`SELECT ${columns} FROM "pi.harness.durable:conversations" WHERE id>=? ORDER BY id LIMIT 1`,
			)
			.get(state.next);
		if (!row) return { seq, end: true } as const;
		const conversation: ConversationRecord = record(row);
		const bookmark: Bookmark = state.conversations.find(
			(c) => c.id === conversation.id,
		)?.bookmark ?? { through: 0, context: initialCarry() };
		const batch = page(db, conversation, bookmark, person);
		return { seq, id: conversation.id, batch } as const;
	} finally {
		db.close();
		const after = lstatSync(file, { bigint: true });
		requireShape(
			before.ino === after.ino &&
				(!closed || (!wal() && !shm() && before.ctimeNs === after.ctimeNs)),
		);
	}
}
