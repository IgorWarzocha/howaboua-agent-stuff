import {
	assertReplyAllowed,
	postSubscription,
	validateChannel,
	validatePostText,
} from "./shared/board-rules.ts";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
	DatabaseSync,
	type SQLInputValue,
	type StatementSync,
} from "node:sqlite";
import { pathToFileURL } from "node:url";
import { caseFold } from "unicode-case-folding";
import { HubIdMismatchError } from "./archive-contract.ts";
import { BOARD_ID_PATTERN } from "./client-config.ts";
import {
	ClosureQueue,
	type ClosureVersion,
	type QueueClaim,
} from "./closure-queue.ts";
import {
	agentPath,
	type BoardParams,
	MUTATIONS,
	required,
	type ThreadStatus,
} from "./contract.ts";
import { metadata, POST_COLUMNS, type PostRecord, preview } from "./paging.ts";
import { PiBoardDelivery, type PiTarget } from "./pi-delivery.ts";
import { queryBoard } from "./queries.ts";
import { serializeBoardResult } from "./response.ts";
import { BoardSessionInbox, SESSION_REF } from "./session-inbox.ts";
import {
	type GeneratedThreadSummary,
	THREAD_SUMMARIES_SCHEMA,
	ThreadSummaries,
} from "./summaries.ts";
import type { SummaryModelSelection } from "./summary-model.ts";
import { deleteThread, deletionReceipt } from "./thread-deletion.ts";
import { minuteTimestamp } from "./shared/timestamps.ts";
import { type HubWorkerFilter, WorkerHubStore } from "./worker-hub.ts";

export type PostWithSeq = PostRecord & { seq: number };

export type BoardScope = {
	boardId: string;
	agentName: string;
	legacyAgentName?: string;
	invocationNamespace: string;
	members: readonly string[];
} & (
	| { source: "pi"; rootSessionId: string; ownerFolder: string }
	| { source: "archive" }
);
export type ArchiveScope = Extract<BoardScope, { source: "archive" }>;
export interface ClosureInput {
	thread_id: string;
	status: Exclude<ThreadStatus, "open">;
	comment: string;
}
interface ClosureSnapshot extends ClosureVersion {
	commentTimestamp: string;
	content: string;
}
const POSTS_INDEXES_SCHEMA = `
CREATE INDEX IF NOT EXISTS posts_board_seq ON posts(board_id,seq DESC);
CREATE INDEX IF NOT EXISTS posts_board_root_seq ON posts(board_id,root,seq DESC);
CREATE INDEX IF NOT EXISTS posts_board_channel_seq ON posts(board_id,channel,seq DESC);
CREATE INDEX IF NOT EXISTS posts_board_author_seq ON posts(board_id,author,seq DESC);
CREATE INDEX IF NOT EXISTS posts_board_roots_seq ON posts(board_id,seq DESC) WHERE id=root;`;
const ARCHIVE_META_SCHEMA = `CREATE TABLE IF NOT EXISTS archive_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`;
const SCHEMA = `
${ARCHIVE_META_SCHEMA}
CREATE TABLE boards (board_id TEXT PRIMARY KEY, root_session_id TEXT NOT NULL, owner_folder TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE channels (board_id TEXT NOT NULL, name TEXT NOT NULL, name_search TEXT NOT NULL, created_at TEXT NOT NULL, author TEXT NOT NULL, PRIMARY KEY(board_id,name));
CREATE TABLE posts (seq INTEGER PRIMARY KEY AUTOINCREMENT,board_id TEXT NOT NULL,id TEXT NOT NULL,channel TEXT NOT NULL,root TEXT NOT NULL,author TEXT NOT NULL,created_at TEXT NOT NULL,text TEXT NOT NULL,body_search TEXT NOT NULL,request_id TEXT NOT NULL,request TEXT NOT NULL,UNIQUE(board_id,id),UNIQUE(board_id,request_id));
CREATE INDEX posts_channel ON posts(board_id,channel,created_at,seq);
CREATE INDEX posts_root ON posts(board_id,root,created_at,seq);
CREATE INDEX posts_order ON posts(board_id,created_at,seq);
${POSTS_INDEXES_SCHEMA}
CREATE TABLE subscriptions (board_id TEXT NOT NULL,target TEXT NOT NULL,agent TEXT NOT NULL,enabled INTEGER NOT NULL,PRIMARY KEY(board_id,target,agent));
PRAGMA user_version=1;`;
const THREAD_STATUS_SCHEMA = `CREATE TABLE IF NOT EXISTS thread_statuses (
board_id TEXT NOT NULL, thread_id TEXT NOT NULL,
status TEXT NOT NULL CHECK(status IN ('open','completed','abandoned')),
message_id TEXT NOT NULL, PRIMARY KEY(board_id,thread_id));`;
const WRITABLE_SCHEMA_OBJECTS = [
	"archive_meta",
	"thread_statuses",
	"thread_summaries",
	"posts_board_seq",
	"posts_board_root_seq",
	"posts_board_channel_seq",
	"posts_board_author_seq",
	"posts_board_roots_seq",
] as const;
const MAX_CACHED_STATEMENTS = 128;

/** Reads never create a file, schema or board. Long-lived callers may reuse a connection across transactions. */
export class BoardStore {
	readonly db: DatabaseSync;
	readonly summaries: ThreadSummaries;
	readonly queue: ClosureQueue;
	readonly sessions: BoardSessionInbox;
	readonly piDelivery: PiBoardDelivery;
	readonly workers: WorkerHubStore;
	private hasThreadStatuses: boolean;
	private readonly aliases: Map<string, string>;
	private readonly tables = new Map<string, boolean>();
	private readonly stmtCache = new Map<string, StatementSync>();
	private schemaVersion: number;
	constructor(
		path: string,
		write: boolean,
		aliases: [string, string][] = [],
		archivedBoard?: string,
	) {
		this.aliases = new Map(aliases);
		const fresh = archivedBoard === undefined && !existsSync(path);
		if (write && fresh)
			mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
		const file =
			write && archivedBoard !== undefined ? pathToFileURL(path) : path;
		if (file instanceof URL) file.searchParams.set("mode", "rw");
		this.db = new DatabaseSync(file instanceof URL ? file.href : file, {
			readOnly: !write,
		});
		try {
			this.db.exec("PRAGMA busy_timeout=5000");
			if (write && archivedBoard !== undefined) {
				// Reject unrelated databases before changing their journal mode.
				if (
					this.one<{ user_version: number }>("PRAGMA user_version")
						?.user_version !== 1 ||
					this.all(
						"SELECT name FROM sqlite_master WHERE type='table' AND name IN ('boards','channels','posts','subscriptions')",
					).length !== 4
				)
					throw new Error("Unsupported board archive schema");
				this.requireBoard(archivedBoard);
			}
			const initialVersion = this.one<{ user_version: number }>(
				"PRAGMA user_version",
			)?.user_version;
			let hasSummaries = false;
			if (write) {
				const needsInit =
					fresh ||
					initialVersion !== 1 ||
					this.all(
						`SELECT name FROM sqlite_master WHERE type IN ('table','index') AND name IN (${WRITABLE_SCHEMA_OBJECTS.map(() => "?").join(",")})`,
						...WRITABLE_SCHEMA_OBJECTS,
					).length !== WRITABLE_SCHEMA_OBJECTS.length ||
					this.one<{ journal_mode: string }>(
						"PRAGMA journal_mode",
					)?.journal_mode?.toLowerCase() !== "wal";
				if (needsInit) {
					if (fresh) chmodSync(path, 0o600);
					if (
						this.one<{ journal_mode: string }>(
							"PRAGMA journal_mode",
						)?.journal_mode?.toLowerCase() !== "wal"
					)
						this.db.exec("PRAGMA journal_mode=WAL");
					this.db.exec("BEGIN IMMEDIATE");
					const version = this.one<{ user_version: number }>(
						"PRAGMA user_version",
					)?.user_version;
					if (
						version === 0 &&
						archivedBoard === undefined &&
						this.all("SELECT name FROM sqlite_master WHERE type='table'")
							.length === 0
					)
						this.db.exec(SCHEMA);
					else if (version !== 1)
						throw new Error("Unsupported board archive schema");
					this.db.exec(ARCHIVE_META_SCHEMA);
					this.run(
						"INSERT OR IGNORE INTO archive_meta (key,value) VALUES ('hub_id',?)",
						randomUUID(),
					);
					this.db.exec(THREAD_STATUS_SCHEMA);
					this.db.exec(POSTS_INDEXES_SCHEMA);
					this.db.exec(THREAD_SUMMARIES_SCHEMA);
					this.db.exec("COMMIT");
				}
				this.hasThreadStatuses = true;
				hasSummaries = true;
				this.tables.set("archive_meta", true);
				this.tables.set("thread_statuses", true);
				this.tables.set("thread_summaries", true);
				if (this.readHubId() === null) {
					this.db.exec("BEGIN IMMEDIATE");
					this.run(
						"INSERT OR IGNORE INTO archive_meta (key,value) VALUES ('hub_id',?)",
						randomUUID(),
					);
					this.db.exec("COMMIT");
				}
			} else {
				if (initialVersion !== 1)
					throw new Error("Unsupported board archive schema");
				const existingTables = new Set(
					this.all<{ name: string }>(
						"SELECT name FROM sqlite_master WHERE type='table' AND name IN ('archive_meta','thread_statuses','thread_summaries','thread_deletion_receipts')",
					).map((row) => row.name),
				);
				this.hasThreadStatuses = existingTables.has("thread_statuses");
				hasSummaries = existingTables.has("thread_summaries");
				this.tables.set("archive_meta", existingTables.has("archive_meta"));
				this.tables.set("thread_statuses", this.hasThreadStatuses);
				this.tables.set("thread_summaries", hasSummaries);
				this.tables.set(
					"thread_deletion_receipts",
					existingTables.has("thread_deletion_receipts"),
				);
			}
			this.schemaVersion = Number(
				this.one<{ schema_version: number }>("PRAGMA schema_version")
					?.schema_version ?? 0,
			);
			this.summaries = new ThreadSummaries(this.db, false, hasSummaries);
			this.queue = new ClosureQueue(this.db);
			this.sessions = new BoardSessionInbox(this.db);
			this.piDelivery = new PiBoardDelivery(this.db);
			this.workers = new WorkerHubStore(this.db, this.sessions);
		} catch (error) {
			if (this.db.isTransaction) {
				try {
					this.db.exec("ROLLBACK");
				} catch {
					// Ignore rollback errors during failed open cleanup.
				}
			}
			this.db.close();
			throw error;
		}
	}
	private syncSchemaCache() {
		const current = Number(
			this.one<{ schema_version: number }>("PRAGMA schema_version")
				?.schema_version ?? 0,
		);
		if (current === this.schemaVersion) return;
		this.schemaVersion = current;
		for (const [name, present] of this.tables) {
			if (!present) this.tables.delete(name);
		}
		if (!this.hasThreadStatuses) {
			this.hasThreadStatuses = this.hasTable("thread_statuses");
		}
		this.summaries.refreshAvailability();
		this.queue.resetTableCache();
		this.sessions.resetTableCache();
		this.piDelivery.resetTableCache();
		this.workers.resetTableCache();
	}
	dataVersion(): number {
		return Number(
			this.one<{ data_version: number }>("PRAGMA data_version")?.data_version ??
				0,
		);
	}
	hasTable(name: string): boolean {
		const cached = this.tables.get(name);
		if (cached !== undefined) return cached;
		const present = Boolean(
			this.one(
				"SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
				name,
			),
		);
		this.tables.set(name, present);
		return present;
	}
	markTablePresent(name: string): void {
		this.tables.set(name, true);
		if (name === "thread_statuses") this.hasThreadStatuses = true;
	}
	private prepare(sql: string): StatementSync {
		let stmt = this.stmtCache.get(sql);
		if (!stmt) {
			if (this.stmtCache.size >= MAX_CACHED_STATEMENTS) this.stmtCache.clear();
			stmt = this.db.prepare(sql);
			this.stmtCache.set(sql, stmt);
		}
		return stmt;
	}
	canonicalAgent(value: string) {
		return this.aliases.get(value) ?? value;
	}
	agentIdentities(value: string) {
		const canonical = this.canonicalAgent(value);
		return [
			canonical,
			...[...this.aliases]
				.filter(([, native]) => native === canonical)
				.map(([legacy]) => legacy),
		];
	}
	one<T>(sql: string, ...args: SQLInputValue[]): T | undefined {
		return this.prepare(sql).get(...args) as T | undefined;
	}
	all<T>(sql: string, ...args: SQLInputValue[]): T[] {
		return this.prepare(sql).all(...args) as T[];
	}
	run(sql: string, ...args: SQLInputValue[]) {
		return this.prepare(sql).run(...args);
	}
	post(board: string, id: string): PostRecord {
		const post = this.one<PostRecord>(
			`SELECT ${POST_COLUMNS} FROM posts WHERE board_id=? AND id=?`,
			board,
			id,
		);
		if (!post) throw new Error("Post not found in this board");
		return post;
	}
	resolvePostWithSeq(board: string, idOrPrefix: string): PostWithSeq {
		const clean = idOrPrefix.trim().toLowerCase();
		if (clean.length === 36) {
			const exact = this.one<PostWithSeq>(
				`SELECT seq,${POST_COLUMNS} FROM posts WHERE board_id=? AND id=?`,
				board,
				clean,
			);
			if (!exact) throw new Error("Thread or post not found in this board");
			return exact;
		}
		const matches = this.all<PostWithSeq>(
			`SELECT seq,${POST_COLUMNS} FROM posts WHERE board_id=? AND id LIKE ? LIMIT 2`,
			board,
			`${clean}%`,
		);
		if (!matches.length)
			throw new Error("Thread or post not found in this board");
		if (matches.length > 1)
			throw new Error("Ambiguous ID prefix; pass more characters");
		return matches[0]!;
	}
	root(board: string, id: string): PostRecord {
		const post = this.post(board, id);
		if (post.thread_id !== id)
			throw new Error(
				`Reply ID supplied. Use root thread_id ${post.thread_id}.`,
			);
		return post;
	}
	resolveRootWithSeq(board: string, idOrPrefix: string): PostWithSeq {
		const post = this.resolvePostWithSeq(board, idOrPrefix);
		if (post.thread_id === post.message_id) return post;
		const root = this.one<PostWithSeq>(
			`SELECT seq,${POST_COLUMNS} FROM posts WHERE board_id=? AND id=?`,
			board,
			post.thread_id,
		);
		if (!root) throw new Error("Thread or post not found in this board");
		return root;
	}
	resolveRoot(board: string, idOrPrefix: string): PostRecord {
		const { seq: _seq, ...root } = this.resolveRootWithSeq(board, idOrPrefix);
		return root;
	}
	threadStatus(
		board: string,
		thread: string,
	): {
		status: ThreadStatus;
		status_message_id: string | null;
	} {
		return (
			(this.hasThreadStatuses
				? this.one<{ status: ThreadStatus; status_message_id: string }>(
						"SELECT status,message_id AS status_message_id FROM thread_statuses WHERE board_id=? AND thread_id=?",
						board,
						thread,
					)
				: undefined) ?? { status: "open", status_message_id: null }
		);
	}
	publicThreadStatus(board: string, thread: string) {
		const { status, status_message_id } = this.threadStatus(board, thread);
		return {
			status,
			...(status_message_id === null ? {} : { status_message_id }),
		};
	}
	threadStatuses(
		board: string,
		threadIds: readonly string[],
	): Map<string, { status: ThreadStatus; status_message_id?: string }> {
		const map = new Map<
			string,
			{ status: ThreadStatus; status_message_id?: string }
		>();
		if (!this.hasThreadStatuses || !threadIds.length) return map;
		const placeholders = threadIds.map(() => "?").join(",");
		const rows = this.db
			.prepare(
				`SELECT thread_id,status,message_id AS status_message_id FROM thread_statuses WHERE board_id=? AND thread_id IN (${placeholders})`,
			)
			.all(board, ...threadIds) as {
			thread_id: string;
			status: ThreadStatus;
			status_message_id: string | null;
		}[];
		for (const row of rows) {
			map.set(row.thread_id, {
				status: row.status,
				...(row.status_message_id === null
					? {}
					: { status_message_id: row.status_message_id }),
			});
		}
		return map;
	}
	channel(board: string, name: string) {
		const channel = this.one<{
			channel_name: string;
			created_at: string;
			created_by: string;
			message_count: number;
			last_message_id: string | null;
		}>(
			`SELECT name AS channel_name,created_at,author AS created_by,
		(SELECT COUNT(*) FROM posts p WHERE p.board_id=c.board_id AND p.channel=c.name) AS message_count,
		(SELECT id FROM posts p WHERE p.board_id=c.board_id AND p.channel=c.name ORDER BY seq DESC LIMIT 1) AS last_message_id
		FROM channels c WHERE board_id=? AND name=?`,
			board,
			name,
		);
		if (!channel) throw new Error("Channel not found in this board");
		return channel;
	}
	private requireBoard(boardId: string) {
		if (!this.one("SELECT 1 FROM boards WHERE board_id=?", boardId))
			throw new Error("Board not found in this archive");
	}
	private readHubId(): string | null {
		if (!this.hasTable("archive_meta")) return null;
		const value = this.one<{ value: string }>(
			"SELECT value FROM archive_meta WHERE key='hub_id'",
		)?.value;
		return typeof value === "string" && value.length > 0 ? value : null;
	}
	/** Persistent archive hub ID, or null for an unmigrated read-only archive. */
	hubId(): string | null {
		if (this.db.isTransaction) return this.readHubId();
		return this.transaction(false, () => this.readHubId());
	}
	/** Assert that the archive's persistent hub ID matches expectedHubId. */
	assertHubId(expectedHubId: string): string {
		const actual = this.hubId();
		if (actual === null || actual !== expectedHubId)
			throw new HubIdMismatchError(expectedHubId, actual);
		return actual;
	}
	/** Resolve the unique board owning an external (non-Pi) session ref. */
	resolveExternalSessionBoard(sessionRef: string): string | undefined {
		if (this.db.isTransaction)
			return this.sessions.resolveExternalSessionBoard(sessionRef);
		return this.transaction(false, () =>
			this.sessions.resolveExternalSessionBoard(sessionRef),
		);
	}
	hasPiBoard(boardId: string, rootSessionId: string) {
		const row = this.one<{ root_session_id: string }>(
			"SELECT root_session_id FROM boards WHERE board_id=?",
			boardId,
		);
		if (!row) return false;
		if (row.root_session_id !== rootSessionId)
			throw new Error("Current Pi session does not own this Board");
		return true;
	}
	readPiEnrollment(
		board: string,
		rootSessionId: string,
		targets: readonly PiTarget[],
	) {
		return this.transaction(false, () => {
			if (!this.hasPiBoard(board, rootSessionId)) return;
			return this.piDelivery.hasDirectory(board, targets)
				? this.piDelivery.latestPostSequence(board)
				: false;
		});
	}
	reconcilePiEnrollment(
		board: string,
		rootSessionId: string,
		targets: readonly PiTarget[],
	) {
		return this.transaction(true, () => {
			if (!this.hasPiBoard(board, rootSessionId)) return;
			return this.piDelivery.reconcile(board, targets);
		});
	}
	pollPiExternalNotices(
		board: string,
		rootSessionId: string,
		afterSeq: number,
	) {
		return this.transaction(false, () =>
			this.hasPiBoard(board, rootSessionId)
				? this.piDelivery.poll(board, afterSeq)
				: { nextCursor: afterSeq, notices: [] },
		);
	}
	readSessionDelivery(
		board: string,
		ref: string,
		options?: { directOnly?: boolean; expectedHubId?: string },
	) {
		return this.transaction(false, () => {
			if (options?.expectedHubId !== undefined)
				this.assertHubId(options.expectedHubId);
			const hub_id = this.readHubId();
			this.requireBoard(board);
			const page = this.sessions.read(board, ref, options);
			if (!page) {
				return options?.directOnly
					? {
							hub_id,
							board_id: board,
							session_ref: ref,
							announcement_pending: false,
							results: [],
							has_more: false,
						}
					: undefined;
			}
			return { hub_id, board_id: board, ...page };
		});
	}
	verifySessionProof(
		board: string,
		ref: string,
		proof: string,
		expectedHubId?: string,
	) {
		return this.transaction(false, () => {
			if (expectedHubId !== undefined) this.assertHubId(expectedHubId);
			const hub_id = this.readHubId();
			this.requireBoard(board);
			this.sessions.verifyProof(board, ref, proof);
			return {
				hub_id,
				board_id: board,
				session_ref: ref,
				verified: true as const,
			};
		});
	}
	enrollSession(
		board: string,
		ref: string,
		host: string,
		options?: { proof?: string; expectedHubId?: string },
	) {
		return this.transaction(true, () => {
			if (options?.expectedHubId !== undefined)
				this.assertHubId(options.expectedHubId);
			const hub_id = this.readHubId();
			this.requireBoard(board);
			this.sessions.enroll(board, ref, host, options?.proof);
			const page = this.sessions.read(board, ref);
			if (!page) throw new Error("Board session could not be registered");
			return { hub_id, board_id: board, ...page };
		});
	}
	claimSessionDelivery(
		board: string,
		ref: string,
		host: string,
		options?: { proof?: string; expectedHubId?: string },
	) {
		if (options?.proof === undefined) {
			const idle = this.transaction(false, () => {
				if (options?.expectedHubId !== undefined)
					this.assertHubId(options.expectedHubId);
				const hub_id = this.readHubId();
				this.requireBoard(board);
				const page = this.sessions.read(board, ref);
				return page && !page.announcement_pending && page.results.length === 0
					? { hub_id, board_id: board, ...page }
					: undefined;
			});
			if (idle) return idle;
		}
		return this.transaction(true, () => {
			if (options?.expectedHubId !== undefined)
				this.assertHubId(options.expectedHubId);
			const hub_id = this.readHubId();
			this.requireBoard(board);
			const page = this.sessions.claim(board, ref, host, options?.proof);
			return { hub_id, board_id: board, ...page };
		});
	}
	hasRegisteredSession(board: string, ref: string) {
		return this.transaction(false, () => this.sessions.hasSession(board, ref));
	}
	acknowledgeSession(
		board: string,
		ref: string,
		ids: readonly string[],
		announce: boolean,
		expectedHubId?: string,
	) {
		return this.transaction(true, () => {
			if (expectedHubId !== undefined) this.assertHubId(expectedHubId);
			const hub_id = this.readHubId();
			this.requireBoard(board);
			const acked = this.sessions.acknowledge(board, ref, ids, announce);
			return { hub_id, board_id: board, session_ref: ref, ...acked };
		});
	}
	deregisterSession(board: string, ref: string, expectedHubId?: string) {
		return this.transaction(true, () => {
			if (expectedHubId !== undefined) this.assertHubId(expectedHubId);
			const hub_id = this.readHubId();
			this.requireBoard(board);
			const removed = this.sessions.deregister(board, ref);
			return { hub_id, board_id: board, session_ref: ref, ...removed };
		});
	}
	registerHubWorker(input: unknown) {
		return this.transaction(true, () => this.workers.register(input));
	}
	bindHubWorker(input: unknown) {
		const probe = this.transaction(false, () =>
			this.workers.peekBindTarget(input),
		);
		if (!probe.found) return { found: false as const, bound: false };
		if (!probe.needsWrite && probe.worker) {
			return {
				found: true as const,
				worker: probe.worker,
				bound: false,
				event_seq: this.latestHubEventSeq(),
			};
		}
		return this.transaction(true, () => this.workers.bindSession(input));
	}
	peekHubWorkerBind(input: unknown) {
		return this.transaction(false, () => this.workers.peekBindTarget(input));
	}
	setHubWorkerWatch(input: unknown) {
		return this.transaction(true, () => this.workers.setWatch(input));
	}
	markHubWorkerExited(input: unknown) {
		return this.transaction(true, () => this.workers.markExited(input));
	}
	enqueueHubWorkerInbox(input: unknown) {
		return this.transaction(true, () => this.workers.enqueueInbox(input));
	}
	peekHubWorkerInbox(input: unknown) {
		return this.transaction(false, () => {
			const state = this.workers.peekInboxState(input);
			return {
				found: state.found,
				...(state.worker_id ? { worker_id: state.worker_id } : {}),
				pending_inbox_count: state.pending_inbox_count,
				pending_board_count: state.pending_board_count,
			};
		});
	}
	peekHubWorkerClaimEmpty(input: unknown) {
		return this.transaction(false, () => {
			const state = this.workers.peekInboxState(input);
			if (!state.found)
				return { found: false as const, items: [], has_more: false };
			if (state.pending_inbox_count === 0 && state.worker) {
				return {
					found: true as const,
					worker_id: state.worker.worker_id,
					name: state.worker.name,
					harness: state.worker.harness,
					...(state.worker.board_id !== null
						? { board_id: state.worker.board_id }
						: {}),
					...(state.worker.board_thread_id !== null
						? { board_thread_id: state.worker.board_thread_id }
						: {}),
					...(state.worker.board_session_ref !== null
						? { board_session_ref: state.worker.board_session_ref }
						: {}),
					items: [],
					has_more: false,
				};
			}
			return undefined;
		});
	}
	claimHubWorkerInbox(input: unknown) {
		const fast = this.peekHubWorkerClaimEmpty(input);
		if (fast) return fast;
		return this.transaction(true, () => this.workers.claimInbox(input));
	}
	hasHubStopTarget(input: unknown) {
		return this.transaction(false, () => this.workers.hasStopTarget(input));
	}
	stopPeekHubWorker(input: unknown) {
		const hasTarget = this.hasHubStopTarget(input);
		if (!hasTarget) {
			return {
				found: false as const,
				should_continue: false,
				pending_inbox_count: 0,
				pending_board_count: 0,
				latest_reply_saved: false,
			};
		}
		return this.transaction(true, () => this.workers.stopPeek(input));
	}
	createHubWorkerTask(input: unknown) {
		return this.transaction(true, () => this.workers.createTask(input));
	}
	completeHubWorkerTask(input: unknown) {
		return this.transaction(true, () => this.workers.completeTask(input));
	}
	getHubWorker(workerId: string) {
		return this.transaction(false, () => this.workers.getWorker(workerId));
	}
	getHubWorkerTask(taskId: string) {
		return this.transaction(false, () => this.workers.getTask(taskId));
	}
	listHubWorkers(filter?: HubWorkerFilter) {
		return this.transaction(false, () => this.workers.listWorkers(filter));
	}
	snapshotHubWorkers(filter?: HubWorkerFilter) {
		return this.transaction(false, () => ({
			workers: this.workers.listWorkers(filter),
			event_seq: this.workers.latestEventSeq(),
			board_seq: this.workers.latestBoardPostSeq(),
		}));
	}
	readHubEventsSince(options?: {
		after_seq?: number;
		controller_session_id?: string;
		worker_id?: string;
		board_id?: string;
		limit?: number;
	}) {
		return this.transaction(false, () => this.workers.readEventsSince(options));
	}
	latestHubEventSeq() {
		return this.transaction(false, () => this.workers.latestEventSeq());
	}
	latestBoardPostSeq(boardId?: string) {
		return this.transaction(false, () =>
			this.workers.latestBoardPostSeq(boardId),
		);
	}
	snapshotHubCursors(boardId?: string) {
		return this.transaction(false, () => ({
			event_seq: this.workers.latestEventSeq(),
			board_seq: this.workers.latestBoardPostSeq(boardId),
		}));
	}
	ensureBoardRow(boardId: string, ownerFolder: string) {
		return this.transaction(true, () => {
			if (this.one("SELECT 1 FROM boards WHERE board_id=?", boardId))
				return false;
			this.run(
				"INSERT INTO boards VALUES(?,?,?,?)",
				boardId,
				"standalone",
				ownerFolder,
				minuteTimestamp(),
			);
			return true;
		});
	}
	read(
		boardId: string | undefined,
		params: BoardParams,
		requireExisting = false,
	) {
		return this.transaction(false, () => {
			if (
				requireExisting &&
				boardId !== undefined &&
				!(params.action === "list" && params.of === "boards")
			)
				this.requireBoard(boardId);
			if (params.action === "list" && params.of === "agents")
				return {
					value: this.sessions.listTargets(
						required(boardId, "board"),
						params,
						this.piDelivery.available,
					),
					recipients: [],
				};
			return { value: queryBoard(this, boardId, params), recipients: [] };
		});
	}
	execute(scope: BoardScope, params: BoardParams, requestId: string) {
		if (!MUTATIONS.has(params.action)) return this.read(scope.boardId, params);
		return this.transaction(true, () => {
			if (scope.source === "archive") this.requireBoard(scope.boardId);
			const result = this.mutate(scope, params, requestId);
			serializeBoardResult(result.value, true);
			return result;
		});
	}
	executeArchiveStatus(
		scope: ArchiveScope,
		params: BoardParams,
		requestId: string,
		model: SummaryModelSelection | undefined,
	) {
		const { boardId } = scope;
		const { status } = params;
		if (params.action !== "status" || status === undefined)
			throw new Error("A thread status is required");
		const invocation = postInvocation(scope, params, requestId);
		return this.transaction(true, () => {
			this.requireBoard(boardId);
			const accepted = this.queue.receipt(boardId, invocation.key);
			if (accepted) {
				if (accepted.request_hash !== closureRequestHash(invocation.request))
					throw new Error(
						"Invocation ID already used for a different Board action",
					);
				this.root(boardId, accepted.thread_id);
				return closureReceiptResult(accepted.thread_id, status);
			}
			const posted = this.replayedPost(boardId, params, invocation);
			if (posted) return posted.value;
			const { thread_id } = this.resolveRoot(
				boardId,
				required(params.thread, "thread"),
			);
			const recordReceipt = () => {
				this.queue.recordReceipt(
					boardId,
					invocation.key,
					thread_id,
					closureRequestHash(invocation.request),
				);
				return closureReceiptResult(thread_id, status);
			};
			if (status !== "open" && model) {
				const closure = {
					thread_id,
					status,
					comment: required(params.text, "text"),
				};
				this.enqueueClosure(scope, closure, model);
				return recordReceipt();
			}
			if (
				status === "open" &&
				this.threadStatus(boardId, thread_id).status === "open" &&
				this.queue.remove(boardId, thread_id)
			)
				return recordReceipt();
			const { value } = this.publish(scope, params, requestId);
			serializeBoardResult(value, true);
			return value;
		});
	}
	adminDeleteThread(scope: ArchiveScope, threadId: string, requestId: string) {
		return this.transaction(true, () => {
			this.requireBoard(scope.boardId);
			const key = invocationKey(scope, requestId);
			if (this.queue.receipt(scope.boardId, key))
				throw new Error(
					"Invocation ID already used for a different Board action",
				);
			return deleteThread(this, scope.boardId, threadId, key);
		});
	}
	adminCancelQueue(boardId: string, threadId: string) {
		return this.transaction(true, () => {
			this.requireBoard(boardId);
			if (!this.queue.remove(boardId, threadId))
				throw new Error("Thread has no queued closure");
			return { thread_id: threadId, cancelled: true };
		});
	}
	adminRetryQueue(boardId: string, threadId: string) {
		return this.transaction(true, () => {
			this.requireBoard(boardId);
			return this.queue.retry(
				boardId,
				threadId,
				this.openClosureVersion(boardId, threadId),
			);
		});
	}
	enqueueArchiveClosure(
		scope: ArchiveScope,
		closure: ClosureInput,
		model: SummaryModelSelection,
		requestId?: string,
	) {
		const params = archiveClosureParams(closure);
		const invocation = requestId
			? postInvocation(scope, params, requestId)
			: undefined;
		return this.transaction(true, () => {
			this.requireBoard(scope.boardId);
			if (invocation) {
				const accepted = this.queue.receipt(scope.boardId, invocation.key);
				if (accepted) {
					if (accepted.request_hash !== closureRequestHash(invocation.request))
						throw new Error(
							"Invocation ID already used for a different Board action",
						);
					this.root(scope.boardId, accepted.thread_id);
					return { thread_id: accepted.thread_id, state: "queued" };
				}
				if (this.replayedPost(scope.boardId, params, invocation))
					throw new Error(
						"Invocation ID already used for a different Board action",
					);
			}
			const queued = this.enqueueClosure(scope, closure, model);
			if (invocation) {
				this.queue.recordReceipt(
					scope.boardId,
					invocation.key,
					closure.thread_id,
					closureRequestHash(invocation.request),
				);
			}
			return queued;
		});
	}
	private enqueueClosure(
		scope: ArchiveScope,
		closure: ClosureInput,
		model: SummaryModelSelection,
	) {
		archiveClosureParams(closure);
		return this.queue.enqueue(
			scope.boardId,
			closure,
			scope.agentName,
			model,
			this.openClosureVersion(scope.boardId, closure.thread_id),
		);
	}
	prepareArchiveClosure(
		scope: ArchiveScope,
		closure: ClosureInput,
		requestId: string,
		claim?: QueueClaim,
	) {
		const params = archiveClosureParams(closure);
		return this.transaction(false, () => {
			this.requireBoard(scope.boardId);
			if (claim)
				this.queue.assertClaim(scope.boardId, closure.thread_id, claim);
			const receipt = postInvocation(scope, params, requestId);
			const replay = this.replayedPost(scope.boardId, params, receipt);
			if (replay) return { replay: replay.value } as const;
			if (!claim && this.queue.status(scope.boardId, closure.thread_id))
				throw new Error(
					"Thread has a queued closure. Cancel it before closing immediately.",
				);
			const version = this.openClosureVersion(scope.boardId, closure.thread_id);
			if (
				claim &&
				(version.statusMessageId !== claim.version.statusMessageId ||
					version.latestMessageId !== claim.version.latestMessageId)
			)
				throw new Error(
					"Thread changed since it was queued. Review it before retrying.",
				);
			const { channel_name } = this.root(scope.boardId, closure.thread_id);
			const posts = this.all<{
				author: string;
				created_at: string;
				text: string;
			}>(
				"SELECT author,created_at,text FROM posts WHERE board_id=? AND root=? ORDER BY seq",
				scope.boardId,
				closure.thread_id,
			);
			const commentTimestamp = minuteTimestamp();
			return {
				snapshot: {
					...version,
					commentTimestamp,
					content: JSON.stringify({
						channel: channel_name,
						status: closure.status,
						posts: [
							...posts.map((post) => ({
								author: post.author,
								timestamp: minuteTimestamp(post.created_at),
								text: post.text,
							})),
							{
								author: scope.agentName,
								timestamp: commentTimestamp,
								text: closure.comment,
								closing_comment: true,
							},
						],
					}),
				} satisfies ClosureSnapshot,
			} as const;
		});
	}
	commitArchiveClosureWithoutSummary(
		scope: ArchiveScope,
		closure: ClosureInput,
		requestId: string,
	) {
		const params = archiveClosureParams(closure);
		return this.transaction(true, () => {
			this.requireBoard(scope.boardId);
			const receipt = postInvocation(scope, params, requestId);
			const replay = this.replayedPost(scope.boardId, params, receipt);
			if (replay) return replay.value;
			if (this.queue.status(scope.boardId, closure.thread_id))
				throw new Error(
					"Thread has a queued closure. Cancel it before closing immediately.",
				);
			this.openClosureVersion(scope.boardId, closure.thread_id);
			const { value } = this.publish(scope, params, requestId);
			serializeBoardResult(value, true);
			return value;
		});
	}
	commitArchiveClosure(
		scope: ArchiveScope,
		closure: ClosureInput,
		requestId: string,
		snapshot: ClosureSnapshot,
		summary: GeneratedThreadSummary,
		claim?: QueueClaim,
	) {
		const params = archiveClosureParams(closure);
		return this.transaction(true, () => {
			this.requireBoard(scope.boardId);
			if (claim)
				this.queue.assertClaim(scope.boardId, closure.thread_id, claim);
			const receipt = postInvocation(scope, params, requestId);
			const replay = this.replayedPost(scope.boardId, params, receipt);
			if (replay) return replay.value;
			const thread = closure.thread_id;
			if (!claim && this.queue.status(scope.boardId, thread))
				throw new Error("Thread was queued while summarizing. No change made.");
			const state = this.threadStatus(scope.boardId, thread);
			const latest = this.latestMessage(scope.boardId, thread);
			if (
				state.status !== "open" ||
				state.status_message_id !== snapshot.statusMessageId ||
				latest !== snapshot.latestMessageId
			)
				throw new Error(
					"Thread changed while summarizing. No change made; refresh and try again.",
				);
			const { value } = this.publish(
				scope,
				params,
				requestId,
				snapshot.commentTimestamp,
			);
			const saved = this.summaries.save(scope.boardId, {
				...summary,
				thread_id: thread,
				status_message_id: value.message_id,
				through_message_id: value.message_id,
			});
			if (!saved)
				throw new Error("Could not save the summary. No change made.");
			serializeBoardResult(value, true);
			if (claim) this.queue.remove(scope.boardId, thread);
			return value;
		});
	}
	private latestMessage(board: string, thread: string) {
		return this.one<{ id: string }>(
			"SELECT id FROM posts WHERE board_id=? AND root=? ORDER BY seq DESC LIMIT 1",
			board,
			thread,
		)?.id;
	}
	private openClosureVersion(board: string, thread: string): ClosureVersion {
		this.root(board, thread);
		const { status, status_message_id } = this.threadStatus(board, thread);
		if (status !== "open")
			throw new Error("Thread already closed. Reopen it before closing again.");
		const latestMessageId = this.latestMessage(board, thread);
		if (!latestMessageId) throw new Error("Thread has no posts");
		return { statusMessageId: status_message_id, latestMessageId };
	}
	private transaction<T>(write: boolean, execute: () => T): T {
		this.db.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
		try {
			this.syncSchemaCache();
			const result = execute();
			this.db.exec("COMMIT");
			return result;
		} catch (error) {
			if (this.db.isTransaction) this.db.exec("ROLLBACK");
			throw error;
		}
	}
	close() {
		this.stmtCache.clear();
		this.db.close();
	}
	private ensureBoard(scope: BoardScope, now: string) {
		if (scope.source !== "pi") return;
		this.run(
			"INSERT OR IGNORE INTO boards VALUES(?,?,?,?)",
			scope.boardId,
			scope.rootSessionId,
			scope.ownerFolder,
			now,
		);
	}
	private insertChannel(scope: BoardScope, name: string, now: string) {
		this.run(
			"INSERT INTO channels VALUES(?,?,?,?,?)",
			scope.boardId,
			name,
			caseFold(name),
			now,
			scope.agentName,
		);
	}
	private subscription(
		board: string,
		target: string,
		agent: string,
		enabled: boolean,
		implicit = false,
	) {
		if (
			implicit &&
			this.one(
				"SELECT 1 FROM subscriptions WHERE board_id=? AND target=? AND agent IN (SELECT value FROM json_each(?))",
				board,
				target,
				JSON.stringify(this.agentIdentities(agent)),
			)
		)
			return;
		this.run(
			implicit
				? "INSERT OR IGNORE INTO subscriptions VALUES(?,?,?,1)"
				: "INSERT INTO subscriptions VALUES(?,?,?,?) ON CONFLICT(board_id,target,agent) DO UPDATE SET enabled=excluded.enabled",
			...[board, target, agent, ...(implicit ? [] : [enabled ? 1 : 0])],
		);
	}
	private memberPath(scope: BoardScope, value: string) {
		return this.canonicalAgent(
			agentPath(value, scope.legacyAgentName ?? scope.agentName),
		);
	}
	private mutate(scope: BoardScope, params: BoardParams, requestId: string) {
		const board = scope.boardId;
		if (
			params.action === "post" ||
			params.action === "reply" ||
			params.action === "status"
		)
			return this.publish(scope, params, requestId);

		let agent = scope.agentName;
		if (params.agent !== undefined) {
			agent = this.memberPath(scope, params.agent);
			if (!scope.members.includes(agent))
				throw new Error(`Agent not bound to this tree: ${agent}`);
		}
		const root =
			params.thread === undefined
				? undefined
				: this.resolveRoot(board, params.thread);
		const channel = this.channel(
			board,
			root?.channel_name ?? required(params.channel, "channel"),
		);
		const thread_id = root?.thread_id ?? null;
		const target = root
			? `thread:${root.thread_id}`
			: `channel:${channel.channel_name}`;
		const last = root
			? (this.one<{ id: string }>(
					"SELECT id FROM posts WHERE board_id=? AND root=? ORDER BY seq DESC LIMIT 1",
					board,
					root.thread_id,
				)?.id ?? null)
			: channel.last_message_id;
		const enabled = params.action === "subscribe";
		this.subscription(board, target, agent, enabled);
		return {
			value: {
				channel_name: channel.channel_name,
				thread_id,
				agent,
				enabled,
				last_message_id: last,
			},
			recipients: [],
		};
	}
	private replayedPost(
		board: string,
		params: BoardParams,
		{ key, request }: ReturnType<typeof postInvocation>,
	) {
		if (this.queue.receipt(board, key))
			throw new Error(
				"Invocation ID already used for a different Board action",
			);
		if (deletionReceipt(this, board, key))
			throw new Error(
				"Invocation ID belongs to a deleted post or thread deletion",
			);
		const previous = this.one<{ id: string; request: string }>(
			"SELECT id,request FROM posts WHERE board_id=? AND request_id=?",
			board,
			key,
		);
		if (previous) {
			if (previous.request !== request)
				throw new Error("Invocation ID already used for a different post");
			return {
				value: {
					...metadata(this.post(board, previous.id)),
					...(params.action === "status" ? { status: params.status } : {}),
				},
				recipients: [],
			};
		}
	}
	private publish(
		scope: BoardScope,
		params: BoardParams,
		requestId: string,
		now = minuteTimestamp(),
	) {
		const board = scope.boardId;
		const receipt = postInvocation(scope, params, requestId);
		const replay = this.replayedPost(board, params, receipt);
		if (replay) return replay;
		const recipients = new Set<string>();
		const directPiRecipients = new Set<string>();
		const standaloneRecipients = new Set<string>();
		const piTargets = new Set<string>();
		for (const ref of params.notify ?? []) {
			// Native Pi members and server sessions share the /<session_id> syntax.
			if (scope.source === "pi") {
				const target = this.memberPath(scope, ref);
				if (scope.members.includes(target)) {
					recipients.add(target);
					if (target !== scope.agentName) directPiRecipients.add(target);
					continue;
				}
			} else if (this.piDelivery.hasTarget(board, ref)) {
				piTargets.add(ref);
				continue;
			}
			if (!SESSION_REF.test(ref) || !this.sessions.hasSession(board, ref))
				throw new Error('Use a registered agent ref from list(of="agents")');
			if (ref !== scope.agentName) standaloneRecipients.add(ref);
		}
		const id = randomUUID();
		let channel: string;
		let root: string = id;
		let channelCreated = false;
		if (params.action === "reply") {
			const post = this.resolveRoot(board, required(params.thread, "thread"));
			channel = post.channel_name;
			root = post.thread_id;
			assertReplyAllowed(
				this.threadStatus(board, root).status,
				channel,
				params.channel,
				scope.source === "pi",
			);
		} else if (params.action === "status") {
			const post = this.resolveRoot(board, required(params.thread, "thread"));
			channel = post.channel_name;
			root = post.thread_id;
		} else {
			channel = required(params.channel, "channel");
			this.ensureBoard(scope, now);
			if (
				!this.one(
					"SELECT 1 FROM channels WHERE board_id=? AND name=?",
					board,
					channel,
				)
			) {
				this.insertChannel(scope, channel, now);
				this.subscription(board, `channel:${channel}`, scope.agentName, true);
				channelCreated = true;
			}
		}
		const target = postSubscription(channel, root, id);
		for (const { agent } of this.all<{ agent: string }>(
			`SELECT s.agent FROM subscriptions s WHERE s.board_id=? AND s.target=? AND s.enabled=1`,
			board,
			target,
		)) {
			const canonical = this.canonicalAgent(agent);
			const override = this.one<{ enabled: number }>(
				"SELECT enabled FROM subscriptions WHERE board_id=? AND target=? AND agent=?",
				board,
				target,
				canonical,
			);
			if (!override || override.enabled) recipients.add(canonical);
		}
		recipients.delete(scope.agentName);
		const text =
			params.action === "status"
				? params.text?.trim()
					? params.text
					: "Reopened."
				: required(params.text, "text");
		const post: PostRecord = {
			message_id: id,
			channel_name: channel,
			author: scope.agentName,
			thread_id: root,
			created_at: now,
			text,
		};
		this.run(
			"INSERT INTO posts(board_id,id,channel,root,author,created_at,text,body_search,request_id,request) VALUES(?,?,?,?,?,?,?,?,?,?)",
			board,
			id,
			channel,
			root,
			scope.agentName,
			now,
			post.text,
			caseFold(post.text),
			receipt.key,
			receipt.request,
		);
		this.sessions.notify(board, id, standaloneRecipients);
		if (scope.source === "archive")
			this.piDelivery.commit(board, id, target, piTargets);
		else if (directPiRecipients.size)
			this.piDelivery.commitNativeDirect(board, id, directPiRecipients);
		if (params.action === "status") {
			const status = required(params.status, "status");
			if (status === "open") this.queue.remove(board, root);
			this.run(
				`INSERT INTO thread_statuses(board_id,thread_id,status,message_id) VALUES(?,?,?,?)
				ON CONFLICT(board_id,thread_id) DO UPDATE SET status=excluded.status,message_id=excluded.message_id`,
				board,
				root,
				status,
				id,
			);
			this.summaries.discard(board, root);
		}
		this.subscription(board, `thread:${root}`, scope.agentName, true, true);
		return {
			value: {
				...metadata(post),
				...(params.action === "status" ? { status: params.status } : {}),
				...(channelCreated ? { channel_created: true } : {}),
			},
			notice: preview(post, 150),
			recipients: [...recipients],
			...(scope.source === "pi" && directPiRecipients.size
				? { directRecipients: [...directPiRecipients] }
				: {}),
		};
	}
}

function invocationKey(scope: BoardScope, requestId: string) {
	const key = `${scope.invocationNamespace}:${requestId}`;
	if (!requestId || Buffer.byteLength(key) > 1024)
		throw new Error("Invalid Board invocation ID");
	return key;
}

function postInvocation(
	scope: BoardScope,
	params: BoardParams,
	requestId: string,
) {
	const key = invocationKey(scope, requestId);
	const request = JSON.stringify(
		Object.fromEntries(
			Object.entries({
				...params,
				notify: params.notify ?? [],
			}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
		),
	);
	return { key, request };
}

function closureRequestHash(request: string) {
	return createHash("sha256").update(request).digest("hex");
}

function closureReceiptResult(thread_id: string, status: ThreadStatus) {
	return status === "open"
		? { thread_id, status, queue_cancelled: true }
		: { thread_id, status, queued: true };
}

/** Create or open a Board archive and ensure the named (or generated) board exists. */
export function ensureArchiveBoard(
	archivePath: string,
	boardId?: string,
	ownerFolder?: string,
): { board_id: string; created: boolean } {
	if (!archivePath)
		throw new Error("An explicit Board archive path is required");
	if (boardId !== undefined && !BOARD_ID_PATTERN.test(boardId))
		throw new Error("Invalid Board ID");
	const resolved = resolve(archivePath);
	const id = boardId ?? randomUUID();
	const store = new BoardStore(resolved, true);
	try {
		const created = store.ensureBoardRow(id, ownerFolder ?? dirname(resolved));
		return { board_id: id, created };
	} finally {
		store.close();
	}
}

function archiveClosureParams(closure: ClosureInput): BoardParams {
	const params: BoardParams = {
		action: "status",
		thread: closure.thread_id,
		status: closure.status,
		text: closure.comment,
	};
	validateMutation(params);
	if (!closure.comment.trim())
		throw new Error("Closing a thread requires nonblank text");
	return params;
}

export function validateMutation(params: BoardParams) {
	if (params.action === "post")
		validateChannel(required(params.channel, "channel"));
	if (params.action === "post" || params.action === "reply")
		validatePostText(required(params.text, "text"));
	if (params.action === "status") validatePostText(params.text, params.status);
}
