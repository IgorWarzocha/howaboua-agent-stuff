import {
	accessSync,
	chmodSync,
	constants,
	existsSync,
	mkdirSync,
} from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
	agentCommsConfigPath,
	BOARD_ID_PATTERN,
	SESSION_REF,
} from "@howaboua/agent-comms-core";

const BINDINGS_DB_FILE = "agy-bindings.sqlite";
const REFRESH_SKIP_WINDOW_MS = 60 * 60 * 1000;
const CLOCK_SKEW_TOLERANCE_MS = 24 * 60 * 60 * 1000;
const MAX_ROWS = 4096;
const DEFAULT_BUSY_TIMEOUT_MS = 1_500;
const EXPECTED_TABLES = ["agy_conversations", "agy_sessions", "agy_tasks"];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS agy_conversations (
	conversation_id TEXT PRIMARY KEY,
	hub_id TEXT NOT NULL,
	board_id TEXT,
	session_ref TEXT,
	updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS agy_conversations_updated ON agy_conversations(updated_at ASC);

CREATE TABLE IF NOT EXISTS agy_sessions (
	session_ref TEXT PRIMARY KEY,
	hub_id TEXT NOT NULL,
	board_id TEXT,
	updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS agy_sessions_updated ON agy_sessions(updated_at ASC);

CREATE TABLE IF NOT EXISTS agy_tasks (
	task_id TEXT PRIMARY KEY,
	hub_id TEXT NOT NULL,
	updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS agy_tasks_updated ON agy_tasks(updated_at ASC);
`;

export type AgyBindingsErrorKind = "conflict" | "corrupt" | "readonly" | "io";

export class AgyBindingsError extends Error {
	readonly kind: AgyBindingsErrorKind;

	constructor(
		kind: AgyBindingsErrorKind,
		message: string,
		options?: ErrorOptions,
	) {
		super(message, options);
		this.name = "AgyBindingsError";
		this.kind = kind;
	}
}

export interface AgyHubBinding {
	hubId: string;
	boardId?: string;
	sessionRef?: string;
	updatedAt: number;
}

export interface AgyTaskBinding {
	hubId: string;
	updatedAt: number;
}

export interface AgyBindingMutation {
	conversation?: {
		id: string;
		hubId: string;
		boardId?: string;
		sessionRef?: string;
	};
	session?: {
		ref: string;
		hubId: string;
		boardId?: string;
	};
	tasks?: Array<{
		id: string;
		hubId: string;
	}>;
}

type ConversationRow = {
	hub_id: unknown;
	board_id: unknown;
	session_ref: unknown;
	updated_at: unknown;
};

type SessionRow = {
	hub_id: unknown;
	board_id: unknown;
	updated_at: unknown;
};

type TaskRow = {
	hub_id: unknown;
	updated_at: unknown;
};

function isValidHubId(value: unknown): value is string {
	return typeof value === "string" && BOARD_ID_PATTERN.test(value);
}

function isValidTimestamp(value: unknown, now: number): value is number {
	return (
		typeof value === "number" &&
		Number.isFinite(value) &&
		value > 0 &&
		value <= now + CLOCK_SKEW_TOLERANCE_MS
	);
}

function isParentDirReadOnly(dbPath: string): boolean {
	try {
		accessSync(dirname(dbPath), constants.W_OK);
		return false;
	} catch (error) {
		const code =
			error && typeof error === "object" && "code" in error
				? String(error.code)
				: "";
		return code === "EROFS" || code === "EACCES" || code === "EPERM";
	}
}

function classifySqliteError(
	error: unknown,
	dbPath: string,
	writing: boolean,
): AgyBindingsError {
	if (error instanceof AgyBindingsError) return error;
	const code =
		error && typeof error === "object" && "code" in error
			? String(error.code)
			: "";
	const errcode =
		error && typeof error === "object" && "errcode" in error
			? Number(error.errcode)
			: NaN;
	const errstr =
		error && typeof error === "object" && "errstr" in error
			? String(error.errstr)
			: "";
	const message = error instanceof Error ? error.message : String(error);
	const isCantOpen =
		errcode === 14 ||
		(errcode & 0xff) === 14 ||
		/unable to open database file/i.test(message + " " + errstr);
	const isReadOnly =
		code === "EROFS" ||
		code === "EACCES" ||
		code === "EPERM" ||
		errcode === 8 ||
		(errcode & 0xff) === 8 ||
		errstr.includes("readonly") ||
		/readonly|read-only/i.test(message) ||
		(isCantOpen && isParentDirReadOnly(dbPath));
	if (isReadOnly) {
		return new AgyBindingsError(
			"readonly",
			`AGY bindings database at ${dbPath} is read-only: ${message}`,
			{ cause: error },
		);
	}
	if (
		/not a database|malformed|corrupt|disk image|no such table|no such column/i.test(
			message + " " + errstr,
		)
	) {
		return new AgyBindingsError(
			"corrupt",
			`Corrupt AGY bindings database at ${dbPath} (remove the file to reset): ${message}`,
			{ cause: error },
		);
	}
	return new AgyBindingsError(
		"io",
		`Cannot ${writing ? "write" : "access"} AGY bindings database at ${dbPath}: ${message}`,
		{ cause: error },
	);
}

function parseHubRow(
	row: ConversationRow | SessionRow,
	dbPath: string,
	now: number,
): AgyHubBinding {
	if (!isValidHubId(row.hub_id) || !isValidTimestamp(row.updated_at, now)) {
		throw new AgyBindingsError(
			"corrupt",
			`Corrupt AGY binding row in ${dbPath} (remove the file to reset).`,
		);
	}
	const boardId =
		row.board_id === null || row.board_id === undefined
			? undefined
			: isValidHubId(row.board_id)
				? row.board_id
				: null;
	if (boardId === null) {
		throw new AgyBindingsError(
			"corrupt",
			`Corrupt AGY binding board_id in ${dbPath} (remove the file to reset).`,
		);
	}
	const rawRef = "session_ref" in row ? row.session_ref : undefined;
	const sessionRef =
		rawRef === null || rawRef === undefined
			? undefined
			: typeof rawRef === "string" && SESSION_REF.test(rawRef)
				? rawRef
				: null;
	if (sessionRef === null) {
		throw new AgyBindingsError(
			"corrupt",
			`Corrupt AGY binding session_ref in ${dbPath} (remove the file to reset).`,
		);
	}
	return {
		hubId: row.hub_id,
		...(boardId ? { boardId } : {}),
		...(sessionRef ? { sessionRef } : {}),
		updatedAt: row.updated_at,
	};
}

function parseTaskRow(
	row: TaskRow,
	dbPath: string,
	now: number,
): AgyTaskBinding {
	if (!isValidHubId(row.hub_id) || !isValidTimestamp(row.updated_at, now)) {
		throw new AgyBindingsError(
			"corrupt",
			`Corrupt AGY task binding row in ${dbPath} (remove the file to reset).`,
		);
	}
	return { hubId: row.hub_id, updatedAt: row.updated_at };
}

function openBindingsReadOnly(
	busyTimeoutMs = DEFAULT_BUSY_TIMEOUT_MS,
): { db: DatabaseSync; dbPath: string } | undefined {
	const dbPath = agentCommsConfigPath(BINDINGS_DB_FILE);
	if (!existsSync(dbPath)) return undefined;
	let db: DatabaseSync | undefined;
	try {
		db = new DatabaseSync(dbPath, { readOnly: true });
		db.exec(`PRAGMA busy_timeout=${Math.max(50, Math.floor(busyTimeoutMs))};`);
		const rows = db
			.prepare(
				"SELECT name FROM sqlite_master WHERE type='table' AND name IN ('agy_conversations','agy_sessions','agy_tasks')",
			)
			.all() as Array<{ name: string }>;
		// A brand-new empty DB created concurrently before schema commit has 0 tables;
		// treat as empty rather than corrupt, while rejecting partial schemas.
		if (rows.length === 0) {
			db.close();
			return undefined;
		}
		if (rows.length !== EXPECTED_TABLES.length) {
			throw new AgyBindingsError(
				"corrupt",
				`Incomplete AGY bindings schema at ${dbPath} (remove the file to reset).`,
			);
		}
		return { db, dbPath };
	} catch (error) {
		try {
			db?.close();
		} catch {
			// Ignore close error while propagating the open/validation failure.
		}
		throw classifySqliteError(error, dbPath, false);
	}
}

function openBindingsReadWrite(busyTimeoutMs = DEFAULT_BUSY_TIMEOUT_MS): {
	db: DatabaseSync;
	dbPath: string;
} {
	const dbPath = agentCommsConfigPath(BINDINGS_DB_FILE);
	const existed = existsSync(dbPath);
	let db: DatabaseSync | undefined;
	try {
		mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
		db = new DatabaseSync(dbPath);
		if (!existed) {
			try {
				chmodSync(dbPath, 0o600);
			} catch {
				// Best-effort permission hardening before WAL creates sidecar files.
			}
		}
		db.exec(`PRAGMA busy_timeout=${Math.max(50, Math.floor(busyTimeoutMs))};`);
		db.exec("PRAGMA journal_mode=WAL;");
		db.exec("BEGIN IMMEDIATE;");
		try {
			db.exec(SCHEMA);
			db.exec("COMMIT;");
		} catch (schemaError) {
			try {
				db.exec("ROLLBACK;");
			} catch {
				// Ignore rollback failure.
			}
			throw schemaError;
		}
		return { db, dbPath };
	} catch (error) {
		try {
			db?.close();
		} catch {
			// Ignore close error while propagating the open/schema failure.
		}
		throw classifySqliteError(error, dbPath, true);
	}
}

function pruneTable(
	db: DatabaseSync,
	table: "agy_conversations" | "agy_sessions" | "agy_tasks",
	pkColumn: "conversation_id" | "session_ref" | "task_id",
): void {
	const countRow = db
		.prepare(`SELECT COUNT(*) AS count FROM ${table}`)
		.get() as { count: number } | undefined;
	const count = countRow?.count ?? 0;
	if (count <= MAX_ROWS) return;
	const excess = count - MAX_ROWS;
	db.prepare(
		`DELETE FROM ${table} WHERE ${pkColumn} IN (
			SELECT ${pkColumn} FROM ${table} ORDER BY updated_at ASC LIMIT ?
		)`,
	).run(excess);
}

function isHubBindingFreshlyEqual(
	existing: AgyHubBinding | undefined,
	hubId: string,
	boardId: string | undefined,
	sessionRef: string | undefined,
	now: number,
): boolean {
	if (!existing || existing.hubId !== hubId) return false;
	if (boardId !== undefined && existing.boardId !== boardId) return false;
	if (sessionRef !== undefined && existing.sessionRef !== sessionRef)
		return false;
	return now - existing.updatedAt < REFRESH_SKIP_WINDOW_MS;
}

export function readAgyConversationBinding(
	conversationId: string,
): AgyHubBinding | undefined {
	const key = conversationId.trim().toLowerCase();
	if (!key) return undefined;
	const opened = openBindingsReadOnly();
	if (!opened) return undefined;
	try {
		const row = opened.db
			.prepare(
				"SELECT hub_id, board_id, session_ref, updated_at FROM agy_conversations WHERE conversation_id = ?",
			)
			.get(key) as ConversationRow | undefined;
		if (!row) return undefined;
		return parseHubRow(row, opened.dbPath, Date.now());
	} catch (error) {
		throw classifySqliteError(error, opened.dbPath, false);
	} finally {
		opened.db.close();
	}
}

export function readAgySessionBinding(
	sessionRef: string,
): AgyHubBinding | undefined {
	const key = sessionRef.trim();
	if (!SESSION_REF.test(key)) return undefined;
	const opened = openBindingsReadOnly();
	if (!opened) return undefined;
	try {
		const row = opened.db
			.prepare(
				"SELECT hub_id, board_id, updated_at FROM agy_sessions WHERE session_ref = ?",
			)
			.get(key) as SessionRow | undefined;
		if (!row) return undefined;
		return parseHubRow(row, opened.dbPath, Date.now());
	} catch (error) {
		throw classifySqliteError(error, opened.dbPath, false);
	} finally {
		opened.db.close();
	}
}

export function readAgyTaskBinding(taskId: string): AgyTaskBinding | undefined {
	const key = taskId.trim().toLowerCase();
	if (!key) return undefined;
	const opened = openBindingsReadOnly();
	if (!opened) return undefined;
	try {
		const row = opened.db
			.prepare("SELECT hub_id, updated_at FROM agy_tasks WHERE task_id = ?")
			.get(key) as TaskRow | undefined;
		if (!row) return undefined;
		return parseTaskRow(row, opened.dbPath, Date.now());
	} catch (error) {
		throw classifySqliteError(error, opened.dbPath, false);
	} finally {
		opened.db.close();
	}
}

export function recordAgyBindings(
	mutation: AgyBindingMutation,
	options?: { busyTimeoutMs?: number },
): void {
	const conv = mutation.conversation
		? (() => {
				const id = mutation.conversation.id.trim().toLowerCase();
				if (!id || !isValidHubId(mutation.conversation.hubId)) return undefined;
				const boardId =
					mutation.conversation.boardId &&
					isValidHubId(mutation.conversation.boardId)
						? mutation.conversation.boardId
						: undefined;
				const sessionRef =
					mutation.conversation.sessionRef &&
					SESSION_REF.test(mutation.conversation.sessionRef)
						? mutation.conversation.sessionRef
						: undefined;
				return {
					id,
					hubId: mutation.conversation.hubId,
					...(boardId ? { boardId } : {}),
					...(sessionRef ? { sessionRef } : {}),
				};
			})()
		: undefined;
	const sess = mutation.session
		? (() => {
				const ref = mutation.session.ref.trim();
				if (!SESSION_REF.test(ref) || !isValidHubId(mutation.session.hubId))
					return undefined;
				const boardId =
					mutation.session.boardId && isValidHubId(mutation.session.boardId)
						? mutation.session.boardId
						: undefined;
				return {
					ref,
					hubId: mutation.session.hubId,
					...(boardId ? { boardId } : {}),
				};
			})()
		: undefined;
	const tasks = (mutation.tasks ?? []).flatMap((item) => {
		const id = item.id.trim().toLowerCase();
		if (!id || !isValidHubId(item.hubId)) return [];
		return [{ id, hubId: item.hubId }];
	});
	if (!conv && !sess && tasks.length === 0) return;

	// Fast-path read-only check: skip opening a write transaction when all requested
	// entries already exist with identical values and recent timestamps.
	const preNow = Date.now();
	const preOpened = openBindingsReadOnly(options?.busyTimeoutMs);
	if (preOpened) {
		try {
			let needsWrite = false;
			if (conv) {
				const row = preOpened.db
					.prepare(
						"SELECT hub_id, board_id, session_ref, updated_at FROM agy_conversations WHERE conversation_id = ?",
					)
					.get(conv.id) as ConversationRow | undefined;
				const existing = row
					? parseHubRow(row, preOpened.dbPath, preNow)
					: undefined;
				if (existing && existing.hubId !== conv.hubId) {
					throw new AgyBindingsError(
						"conflict",
						`AGY conversation is already bound to hub ${existing.hubId}; refusing rebind to ${conv.hubId}.`,
					);
				}
				if (
					!isHubBindingFreshlyEqual(
						existing,
						conv.hubId,
						conv.boardId,
						conv.sessionRef,
						preNow,
					)
				) {
					needsWrite = true;
				}
				const effectiveRef = conv.sessionRef ?? existing?.sessionRef;
				if (effectiveRef) {
					const sRow = preOpened.db
						.prepare(
							"SELECT hub_id, board_id, updated_at FROM agy_sessions WHERE session_ref = ?",
						)
						.get(effectiveRef) as SessionRow | undefined;
					const existingSess = sRow
						? parseHubRow(sRow, preOpened.dbPath, preNow)
						: undefined;
					if (existingSess && existingSess.hubId !== conv.hubId) {
						throw new AgyBindingsError(
							"conflict",
							`AGY session ${effectiveRef} is already bound to hub ${existingSess.hubId}; refusing rebind to ${conv.hubId}.`,
						);
					}
					if (
						!isHubBindingFreshlyEqual(
							existingSess,
							conv.hubId,
							conv.boardId ?? existing?.boardId,
							undefined,
							preNow,
						)
					) {
						needsWrite = true;
					}
				}
			}
			if (sess) {
				const sRow = preOpened.db
					.prepare(
						"SELECT hub_id, board_id, updated_at FROM agy_sessions WHERE session_ref = ?",
					)
					.get(sess.ref) as SessionRow | undefined;
				const existingSess = sRow
					? parseHubRow(sRow, preOpened.dbPath, preNow)
					: undefined;
				if (existingSess && existingSess.hubId !== sess.hubId) {
					throw new AgyBindingsError(
						"conflict",
						`AGY session ${sess.ref} is already bound to hub ${existingSess.hubId}; refusing rebind to ${sess.hubId}.`,
					);
				}
				if (
					!isHubBindingFreshlyEqual(
						existingSess,
						sess.hubId,
						sess.boardId,
						undefined,
						preNow,
					)
				) {
					needsWrite = true;
				}
			}
			for (const task of tasks) {
				const tRow = preOpened.db
					.prepare("SELECT hub_id, updated_at FROM agy_tasks WHERE task_id = ?")
					.get(task.id) as TaskRow | undefined;
				const existingTask = tRow
					? parseTaskRow(tRow, preOpened.dbPath, preNow)
					: undefined;
				if (existingTask && existingTask.hubId !== task.hubId) {
					throw new AgyBindingsError(
						"conflict",
						`AGY task ${task.id} is already bound to hub ${existingTask.hubId}; refusing rebind to ${task.hubId}.`,
					);
				}
				if (
					!existingTask ||
					preNow - existingTask.updatedAt >= REFRESH_SKIP_WINDOW_MS
				) {
					needsWrite = true;
				}
			}
			if (!needsWrite) return;
		} catch (error) {
			throw classifySqliteError(error, preOpened.dbPath, false);
		} finally {
			preOpened.db.close();
		}
	}

	const { db, dbPath } = openBindingsReadWrite(options?.busyTimeoutMs);
	let inTransaction = false;
	try {
		const now = Date.now();
		db.exec("BEGIN IMMEDIATE;");
		inTransaction = true;

		if (conv) {
			const row = db
				.prepare(
					"SELECT hub_id, board_id, session_ref, updated_at FROM agy_conversations WHERE conversation_id = ?",
				)
				.get(conv.id) as ConversationRow | undefined;
			const existing = row ? parseHubRow(row, dbPath, now) : undefined;
			if (existing && existing.hubId !== conv.hubId) {
				throw new AgyBindingsError(
					"conflict",
					`AGY conversation is already bound to hub ${existing.hubId}; refusing rebind to ${conv.hubId}.`,
				);
			}
			const effectiveBoardId = conv.boardId ?? existing?.boardId ?? null;
			const effectiveSessionRef =
				conv.sessionRef ?? existing?.sessionRef ?? null;
			if (effectiveSessionRef) {
				const sRow = db
					.prepare(
						"SELECT hub_id, board_id, updated_at FROM agy_sessions WHERE session_ref = ?",
					)
					.get(effectiveSessionRef) as SessionRow | undefined;
				const existingSess = sRow ? parseHubRow(sRow, dbPath, now) : undefined;
				if (existingSess && existingSess.hubId !== conv.hubId) {
					throw new AgyBindingsError(
						"conflict",
						`AGY session ${effectiveSessionRef} is already bound to hub ${existingSess.hubId}; refusing rebind to ${conv.hubId}.`,
					);
				}
				db.prepare(
					`INSERT INTO agy_sessions (session_ref, hub_id, board_id, updated_at)
					VALUES (?, ?, ?, ?)
					ON CONFLICT(session_ref) DO UPDATE SET
						board_id = COALESCE(excluded.board_id, agy_sessions.board_id),
						updated_at = excluded.updated_at`,
				).run(effectiveSessionRef, conv.hubId, effectiveBoardId, now);
			}
			db.prepare(
				`INSERT INTO agy_conversations (conversation_id, hub_id, board_id, session_ref, updated_at)
				VALUES (?, ?, ?, ?, ?)
				ON CONFLICT(conversation_id) DO UPDATE SET
					board_id = COALESCE(excluded.board_id, agy_conversations.board_id),
					session_ref = COALESCE(excluded.session_ref, agy_conversations.session_ref),
					updated_at = excluded.updated_at`,
			).run(conv.id, conv.hubId, effectiveBoardId, effectiveSessionRef, now);
			pruneTable(db, "agy_conversations", "conversation_id");
			if (effectiveSessionRef) pruneTable(db, "agy_sessions", "session_ref");
		}

		if (sess) {
			const sRow = db
				.prepare(
					"SELECT hub_id, board_id, updated_at FROM agy_sessions WHERE session_ref = ?",
				)
				.get(sess.ref) as SessionRow | undefined;
			const existingSess = sRow ? parseHubRow(sRow, dbPath, now) : undefined;
			if (existingSess && existingSess.hubId !== sess.hubId) {
				throw new AgyBindingsError(
					"conflict",
					`AGY session ${sess.ref} is already bound to hub ${existingSess.hubId}; refusing rebind to ${sess.hubId}.`,
				);
			}
			const effectiveBoardId = sess.boardId ?? existingSess?.boardId ?? null;
			db.prepare(
				`INSERT INTO agy_sessions (session_ref, hub_id, board_id, updated_at)
				VALUES (?, ?, ?, ?)
				ON CONFLICT(session_ref) DO UPDATE SET
					board_id = COALESCE(excluded.board_id, agy_sessions.board_id),
					updated_at = excluded.updated_at`,
			).run(sess.ref, sess.hubId, effectiveBoardId, now);
			pruneTable(db, "agy_sessions", "session_ref");
		}

		for (const task of tasks) {
			const tRow = db
				.prepare("SELECT hub_id, updated_at FROM agy_tasks WHERE task_id = ?")
				.get(task.id) as TaskRow | undefined;
			const existingTask = tRow ? parseTaskRow(tRow, dbPath, now) : undefined;
			if (existingTask && existingTask.hubId !== task.hubId) {
				throw new AgyBindingsError(
					"conflict",
					`AGY task ${task.id} is already bound to hub ${existingTask.hubId}; refusing rebind to ${task.hubId}.`,
				);
			}
			db.prepare(
				`INSERT INTO agy_tasks (task_id, hub_id, updated_at)
				VALUES (?, ?, ?)
				ON CONFLICT(task_id) DO UPDATE SET updated_at = excluded.updated_at`,
			).run(task.id, task.hubId, now);
		}
		if (tasks.length > 0) pruneTable(db, "agy_tasks", "task_id");

		db.exec("COMMIT;");
		inTransaction = false;
	} catch (error) {
		if (inTransaction) {
			try {
				db.exec("ROLLBACK;");
			} catch {
				// Ignore rollback failure when the underlying error is already fatal.
			}
		}
		throw classifySqliteError(error, dbPath, true);
	} finally {
		db.close();
	}
}
