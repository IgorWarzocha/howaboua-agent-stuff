import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { RebillState } from "./rebill.ts";
import type { Header } from "./requests.ts";

export interface FileCursor {
	identity: string;
	offset: number;
	tail: string;
	discarding: boolean;
	anchor: string;
	header: Header;
	malformed: number;
	invalidUsage: number;
	rewrites: number;
	rebill?: RebillState;
	rebillVersion?: number;
}
const GENERATED_RECORD_COLUMNS = [
	"session_id",
	"project",
	"model",
	"lane",
	"scope",
	"measurement",
	"status",
	"transport",
	"continuation",
	"correlation",
	"request_seen",
	"input_tokens",
	"cached_tokens",
	"output_tokens",
	"retries",
	"fallbacks",
	"rebill_tokens",
	"rebill_cost",
	"rebill_unclassified",
] as const;

function recordsTableSql(tableName: string): string {
	return `CREATE TABLE IF NOT EXISTS ${tableName} (
		id TEXT PRIMARY KEY,
		file TEXT NOT NULL REFERENCES files(name) ON DELETE CASCADE,
		day TEXT NOT NULL,
		time TEXT NOT NULL,
		data TEXT NOT NULL,
		session_id TEXT GENERATED ALWAYS AS (json_extract(data, '$.row.sessionId')) STORED,
		project TEXT GENERATED ALWAYS AS (json_extract(data, '$.row.project')) STORED,
		model TEXT GENERATED ALWAYS AS (json_extract(data, '$.row.model')) STORED,
		lane TEXT GENERATED ALWAYS AS (json_extract(data, '$.row.lane')) STORED,
		scope TEXT GENERATED ALWAYS AS (json_extract(data, '$.row.scope')) STORED,
		measurement TEXT GENERATED ALWAYS AS (json_extract(data, '$.row.measurement')) STORED,
		status TEXT GENERATED ALWAYS AS (json_extract(data, '$.row.status')) STORED,
		transport TEXT GENERATED ALWAYS AS (json_extract(data, '$.row.transport')) STORED,
		continuation TEXT GENERATED ALWAYS AS (json_extract(data, '$.row.continuation')) STORED,
		correlation TEXT GENERATED ALWAYS AS (json_extract(data, '$.row.correlation')) STORED,
		request_seen INTEGER GENERATED ALWAYS AS (json_extract(data, '$.requestSeen')) STORED,
		input_tokens INTEGER GENERATED ALWAYS AS (json_extract(data, '$.row.inputTokens')) STORED,
		cached_tokens INTEGER GENERATED ALWAYS AS (json_extract(data, '$.row.cachedTokens')) STORED,
		output_tokens INTEGER GENERATED ALWAYS AS (json_extract(data, '$.row.outputTokens')) STORED,
		retries INTEGER GENERATED ALWAYS AS (json_extract(data, '$.row.retries')) STORED,
		fallbacks INTEGER GENERATED ALWAYS AS (json_extract(data, '$.row.fallbacks')) STORED,
		rebill_tokens INTEGER GENERATED ALWAYS AS (json_extract(data, '$.row.rebill.tokens')) STORED,
		rebill_cost REAL GENERATED ALWAYS AS (json_extract(data, '$.row.rebill.cost')) STORED,
		rebill_unclassified INTEGER GENERATED ALWAYS AS (json_extract(data, '$.rebillUnclassified')) STORED
	)`;
}

const RECORDS_INDEXES_SQL = `
	CREATE INDEX IF NOT EXISTS record_time ON records(time DESC, id);
	CREATE INDEX IF NOT EXISTS record_day ON records(day);
	CREATE INDEX IF NOT EXISTS record_session ON records(session_id, time DESC, id);
	CREATE INDEX IF NOT EXISTS record_project ON records(project, time DESC, id);
	CREATE INDEX IF NOT EXISTS record_model ON records(model, time DESC, id);
	CREATE INDEX IF NOT EXISTS record_lane ON records(lane, time DESC, id);
	CREATE INDEX IF NOT EXISTS record_scope ON records(scope, time DESC, id);
	CREATE INDEX IF NOT EXISTS record_measurement ON records(measurement, time DESC, id);
	CREATE INDEX IF NOT EXISTS record_facets ON records(model, scope);
`;

export function hasIndexedRecordColumns(db: DatabaseSync): boolean {
	const existing = new Set<string>();
	for (const row of db.prepare("PRAGMA table_xinfo(records)").all()) {
		if (typeof row["name"] === "string") existing.add(row["name"]);
	}
	return GENERATED_RECORD_COLUMNS.every((column) => existing.has(column));
}

export function openIndex(
	stateDirectory: string,
	directory: string,
): DatabaseSync {
	mkdirSync(stateDirectory, { recursive: true, mode: 0o700 });
	const db = new DatabaseSync(join(stateDirectory, "collector.sqlite"));
	db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;
		CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
		CREATE TABLE IF NOT EXISTS files (name TEXT PRIMARY KEY, data TEXT NOT NULL);
		${recordsTableSql("records")};`);
	db.exec(`CREATE TABLE IF NOT EXISTS rebill_files (
		name TEXT PRIMARY KEY REFERENCES files(name) ON DELETE CASCADE, data TEXT NOT NULL);`);
	const previous = db
		.prepare("SELECT value FROM meta WHERE key='directory'")
		.get();
	if (previous && previous["value"] !== directory) {
		db.close();
		throw new Error(
			"Collector state belongs to another log directory; use a separate tab state directory.",
		);
	}
	if (!hasIndexedRecordColumns(db)) {
		db.exec("BEGIN IMMEDIATE");
		try {
			db.exec(`DROP TABLE IF EXISTS records_migrated;
				${recordsTableSql("records_migrated")};
				INSERT INTO records_migrated (id, file, day, time, data)
					SELECT id, file, day, time, data FROM records;
				DROP TABLE records;
				ALTER TABLE records_migrated RENAME TO records;`);
			db.exec("COMMIT");
		} catch (error) {
			db.exec("ROLLBACK");
			db.close();
			throw error;
		}
	}
	db.exec(RECORDS_INDEXES_SQL);
	db.prepare("INSERT OR IGNORE INTO meta VALUES ('directory', ?)").run(
		directory,
	);
	db.exec("INSERT OR IGNORE INTO meta VALUES ('revision', '0')");
	return db;
}

export function blankCursor(identity: string, rewrites = 0): FileCursor {
	return {
		identity,
		offset: 0,
		tail: "",
		discarding: false,
		anchor: createHash("sha256").digest("hex"),
		header: { epoch: 0, sessionId: null, sessionName: null, project: null },
		malformed: 0,
		invalidUsage: 0,
		rewrites,
	};
}
