import {
	createHash,
	randomBytes,
	randomUUID,
	timingSafeEqual,
} from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import {
	bool,
	compile,
	int,
	map,
	obj,
	oneOf,
	opt,
	str,
} from "@earendil-works/pi-schema";
import { BOARD_ID_PATTERN } from "./client-config.ts";
import { boardSessionRef, type BoardSessionInbox } from "./session-inbox.ts";
import { minuteTimestamp } from "./shared/timestamps.ts";

export const HUB_WORKER_BACKENDS = ["core", "rex"] as const;
export type HubWorkerBackend = (typeof HUB_WORKER_BACKENDS)[number];

export const HUB_WORKER_HARNESSES = ["agy", "claude", "codex", "pi"] as const;
export type HubWorkerHarness = (typeof HUB_WORKER_HARNESSES)[number];

export const HUB_WORKER_STATES = ["active", "exited"] as const;
export type HubWorkerState = (typeof HUB_WORKER_STATES)[number];

export const HUB_TASK_STATES = ["active", "done", "blocked", "exited"] as const;
export type HubTaskState = (typeof HUB_TASK_STATES)[number];

export const HUB_INBOX_KINDS = ["message", "task", "system"] as const;
export type HubInboxKind = (typeof HUB_INBOX_KINDS)[number];

export const HUB_EVENT_KINDS = [
	"worker_registered",
	"worker_bound",
	"worker_updated",
	"worker_exited",
	"worker_inbox_enqueued",
	"worker_stopped",
	"task_created",
	"task_settled",
] as const;
export type HubEventKind = (typeof HUB_EVENT_KINDS)[number];

const UUID_PATTERN =
	"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
const MAX_PAYLOAD_BYTES = 256 * 1024;
const DEFAULT_CLAIM_LIMIT = 20;
const MAX_CLAIM_LIMIT = 50;
const DEFAULT_EVENT_LIMIT = 200;
const MAX_EVENT_LIMIT = 500;

export const NON_CONTINUABLE_STOP_REASONS = new Set<string>([
	"ERROR",
	"USER_CANCELED",
	"MAX_INVOCATIONS",
	"MAX_FORCED_INVOCATIONS",
	"MAX_TOKEN_BUDGET_EXCEEDED",
	"TERMINAL_CUSTOM_HOOK",
]);

export interface HubWorkerTaskView {
	task_id: string;
	worker_id: string;
	state: HubTaskState;
	summary?: string;
	created_at: string;
	settled_at?: string;
	created_seq: number;
	settled_seq?: number;
}

export interface HubWorkerRecord {
	worker_id: string;
	host_id: string;
	backend: HubWorkerBackend;
	terminal_id: string;
	pid: number;
	created_ms?: number;
	process_gen: string;
	harness: HubWorkerHarness;
	harness_session_id?: string;
	controller_session_id: string;
	controller_host_id?: string;
	name: string;
	board_id?: string;
	board_thread_id?: string;
	board_session_ref?: string;
	watch: boolean;
	state: HubWorkerState;
	latest_reply?: string;
	latest_reply_seq: number;
	latest_reply_watched: boolean;
	latest_stop_reason?: string;
	active_task?: HubWorkerTaskView;
	pending_inbox_count: number;
	pending_board_count: number;
	created_at: string;
	updated_at: string;
}

export interface HubInboxItem {
	seq: number;
	worker_id: string;
	kind: HubInboxKind;
	sender: Record<string, string>;
	body: string;
	task_id?: string;
	task_token?: string;
	created_at: string;
}

export interface HubEventRecord {
	seq: number;
	kind: HubEventKind;
	worker_id?: string;
	controller_session_id?: string;
	board_id?: string;
	payload: Record<string, unknown>;
	created_at: string;
}

export interface RegisterHubWorkerResult {
	worker: HubWorkerRecord;
	created: boolean;
	superseded_worker_ids: string[];
	event_seq: number;
	bind_token?: string;
}

export interface BindHubWorkerResult {
	found: boolean;
	worker?: HubWorkerRecord;
	bound: boolean;
	event_seq?: number;
}

export interface ClaimHubWorkerInboxResult {
	found: boolean;
	worker_id?: string;
	name?: string;
	harness?: HubWorkerHarness;
	board_id?: string;
	board_thread_id?: string;
	board_session_ref?: string;
	items: HubInboxItem[];
	has_more: boolean;
}

export interface StopPeekHubWorkerResult {
	found: boolean;
	worker_id?: string;
	should_continue: boolean;
	reason?: string;
	pending_inbox_count: number;
	pending_board_count: number;
	latest_reply_saved: boolean;
	event_seq?: number;
}

export interface CreateHubWorkerTaskResult {
	task: HubWorkerTaskView;
	task_token: string;
	inbox_seq: number;
	pending_inbox_count: number;
	event_seq: number;
}

export interface CompleteHubWorkerTaskResult {
	ok: true;
	task: HubWorkerTaskView;
	duplicate: boolean;
	event_seq: number;
}

export interface HubEventsPage {
	events: HubEventRecord[];
	latest_event_seq: number;
	latest_board_seq: number;
	resync_required: boolean;
}

export interface HubWorkerFilter {
	worker_id?: string;
	controller_session_id?: string;
	host_id?: string;
	backend?: HubWorkerBackend;
	harness?: HubWorkerHarness;
	harness_session_id?: string;
	state?: HubWorkerState | "all";
}

export function makeProcessGen(pid: number, createdMs?: number): string {
	return createdMs === undefined ? `${pid}:` : `${pid}:${createdMs}`;
}

export function hubHarnessToBoardHost(
	harness: HubWorkerHarness,
): "antigravity" | "claude" | "codex" | "pi" {
	return harness === "agy" ? "antigravity" : harness;
}

export function normalizeHarnessSessionId(
	harness: HubWorkerHarness,
	sessionId: string,
): string {
	const trimmed = sessionId.trim();
	return harness === "agy" ? trimmed.toLowerCase() : trimmed;
}

/** Canonical session_id input to boardSessionRef() matching each harness hook. */
export function hubBoardSessionId(
	harness: HubWorkerHarness,
	harnessSessionId: string,
): string {
	const normalized = normalizeHarnessSessionId(harness, harnessSessionId);
	if (harness === "claude" || harness === "codex") {
		return JSON.stringify(["session", normalized]);
	}
	return normalized;
}

export function truncateHubReply(
	value: string,
	maxBytes = MAX_PAYLOAD_BYTES,
): string {
	if (Buffer.byteLength(value, "utf8") <= maxBytes) return value;
	const suffix = "\n…[truncated]";
	const budget = Math.max(0, maxBytes - Buffer.byteLength(suffix, "utf8"));
	const buf = Buffer.from(value, "utf8");
	let end = Math.min(budget, buf.length);
	// Avoid slicing in the middle of a multi-byte UTF-8 sequence.
	while (end > 0 && (buf[end]! & 0xc0) === 0x80) end -= 1;
	return buf.subarray(0, end).toString("utf8") + suffix;
}

function sha256Hex(value: string): string {
	return createHash("sha256").update(value).digest("hex");
}

function hasControlChars(value: string): boolean {
	return /\p{Cc}/u.test(value);
}

function assertCleanToken(value: string, label: string): void {
	if (!value.trim() || hasControlChars(value))
		throw new Error(`Invalid ${label}`);
}

function assertBodySize(value: string, label: string): void {
	if (!value.trim() || Buffer.byteLength(value, "utf8") > MAX_PAYLOAD_BYTES)
		throw new Error(`${label} must be non-empty and within 256 KiB`);
}

const SenderSchema = map(str({ minLength: 1, maxLength: 512 }));

const registerWorkerValidator = compile(
	obj(
		{
			worker_id: opt(str({ pattern: UUID_PATTERN })),
			host_id: str({ minLength: 1, maxLength: 256 }),
			backend: oneOf(HUB_WORKER_BACKENDS),
			terminal_id: str({ minLength: 1, maxLength: 256 }),
			pid: int({ minimum: 1 }),
			created_ms: opt(int({ minimum: 0 })),
			harness: oneOf(HUB_WORKER_HARNESSES),
			harness_session_id: opt(str({ minLength: 1, maxLength: 256 })),
			controller_session_id: str({ minLength: 1, maxLength: 256 }),
			controller_host_id: opt(str({ minLength: 1, maxLength: 256 })),
			name: str({ minLength: 1, maxLength: 128 }),
			board_id: opt(str({ pattern: BOARD_ID_PATTERN.source })),
			board_thread_id: opt(str({ pattern: UUID_PATTERN })),
			watch: opt(bool()),
		},
		{ open: false },
	),
);

const bindWorkerValidator = compile(
	obj(
		{
			worker_id: opt(str({ pattern: UUID_PATTERN })),
			host_id: opt(str({ minLength: 1, maxLength: 256 })),
			backend: opt(oneOf(HUB_WORKER_BACKENDS)),
			terminal_id: opt(str({ minLength: 1, maxLength: 256 })),
			harness: oneOf(HUB_WORKER_HARNESSES),
			harness_session_id: str({ minLength: 1, maxLength: 256 }),
			bind_token: opt(str({ minLength: 1, maxLength: 256 })),
			enroll_board: opt(bool()),
		},
		{ open: false },
	),
);

const watchWorkerValidator = compile(
	obj(
		{
			worker_id: str({ pattern: UUID_PATTERN }),
			watch: bool(),
			controller_session_id: opt(str({ minLength: 1, maxLength: 256 })),
		},
		{ open: false },
	),
);

const exitWorkerValidator = compile(
	obj(
		{
			worker_id: str({ pattern: UUID_PATTERN }),
			controller_session_id: opt(str({ minLength: 1, maxLength: 256 })),
			reason: opt(str({ minLength: 1, maxLength: 2048 })),
		},
		{ open: false },
	),
);

const enqueueInboxValidator = compile(
	obj(
		{
			worker_id: str({ pattern: UUID_PATTERN }),
			kind: opt(oneOf(["message", "system"] as const)),
			sender: opt(SenderSchema),
			body: str({ minLength: 1 }),
			controller_session_id: opt(str({ minLength: 1, maxLength: 256 })),
		},
		{ open: false },
	),
);

const claimInboxValidator = compile(
	obj(
		{
			worker_id: opt(str({ pattern: UUID_PATTERN })),
			harness: opt(oneOf(HUB_WORKER_HARNESSES)),
			harness_session_id: opt(str({ minLength: 1, maxLength: 256 })),
			limit: opt(int({ minimum: 1, maximum: MAX_CLAIM_LIMIT })),
		},
		{ open: false },
	),
);

const stopPeekValidator = compile(
	obj(
		{
			worker_id: opt(str({ pattern: UUID_PATTERN })),
			harness: opt(oneOf(HUB_WORKER_HARNESSES)),
			harness_session_id: opt(str({ minLength: 1, maxLength: 256 })),
			latest_reply: opt(str()),
			termination_reason: opt(str({ minLength: 1, maxLength: 128 })),
			continuation_active: opt(bool()),
		},
		{ open: false },
	),
);

const createTaskValidator = compile(
	obj(
		{
			worker_id: str({ pattern: UUID_PATTERN }),
			task_id: opt(str({ pattern: UUID_PATTERN })),
			prompt: str({ minLength: 1 }),
			sender: opt(SenderSchema),
			controller_session_id: opt(str({ minLength: 1, maxLength: 256 })),
		},
		{ open: false },
	),
);

const completeTaskValidator = compile(
	obj(
		{
			task_id: str({ pattern: UUID_PATTERN }),
			task_token: str({ minLength: 16, maxLength: 256 }),
			status: oneOf(["done", "blocked"] as const),
			summary: str({ minLength: 1 }),
		},
		{ open: false },
	),
);

const SCHEMA = `
CREATE TABLE IF NOT EXISTS hub_workers (
	worker_id TEXT PRIMARY KEY,
	host_id TEXT NOT NULL,
	backend TEXT NOT NULL CHECK(backend IN ('core','rex')),
	terminal_id TEXT NOT NULL,
	process_pid INTEGER NOT NULL,
	process_created_ms INTEGER,
	process_gen TEXT NOT NULL,
	harness TEXT NOT NULL CHECK(harness IN ('agy','claude','codex','pi')),
	harness_session_id TEXT,
	controller_session_id TEXT NOT NULL,
	controller_host_id TEXT,
	name TEXT NOT NULL,
	board_id TEXT,
	board_thread_id TEXT,
	board_session_ref TEXT,
	watch INTEGER NOT NULL DEFAULT 1,
	state TEXT NOT NULL DEFAULT 'active' CHECK(state IN ('active','exited')),
	latest_reply TEXT,
	latest_reply_seq INTEGER NOT NULL DEFAULT 0,
	latest_reply_watched INTEGER NOT NULL DEFAULT 1,
	bind_token_hash TEXT,
	latest_stop_reason TEXT,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	UNIQUE(host_id, backend, terminal_id, process_gen)
);
CREATE UNIQUE INDEX IF NOT EXISTS hub_workers_active_slot
	ON hub_workers(host_id, backend, terminal_id)
	WHERE state = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS hub_workers_active_harness_session
	ON hub_workers(harness, harness_session_id)
	WHERE harness_session_id IS NOT NULL AND state = 'active';
CREATE INDEX IF NOT EXISTS hub_workers_controller
	ON hub_workers(controller_session_id, state);

CREATE TABLE IF NOT EXISTS hub_worker_inbox (
	seq INTEGER PRIMARY KEY AUTOINCREMENT,
	worker_id TEXT NOT NULL,
	kind TEXT NOT NULL CHECK(kind IN ('message','task','system')),
	sender TEXT NOT NULL,
	body TEXT NOT NULL,
	task_id TEXT,
	task_token TEXT,
	created_at TEXT NOT NULL,
	claimed_at TEXT
);
CREATE INDEX IF NOT EXISTS hub_worker_inbox_pending
	ON hub_worker_inbox(worker_id, seq)
	WHERE claimed_at IS NULL;

CREATE TABLE IF NOT EXISTS hub_worker_tasks (
	task_id TEXT PRIMARY KEY,
	worker_id TEXT NOT NULL,
	task_token_hash TEXT NOT NULL,
	state TEXT NOT NULL CHECK(state IN ('active','done','blocked','exited')),
	summary TEXT,
	created_at TEXT NOT NULL,
	settled_at TEXT,
	created_seq INTEGER NOT NULL,
	settled_seq INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS hub_worker_tasks_one_active
	ON hub_worker_tasks(worker_id)
	WHERE state = 'active';

CREATE TABLE IF NOT EXISTS hub_events (
	seq INTEGER PRIMARY KEY AUTOINCREMENT,
	kind TEXT NOT NULL,
	worker_id TEXT,
	controller_session_id TEXT,
	board_id TEXT,
	payload TEXT NOT NULL,
	created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS hub_events_controller_seq
	ON hub_events(controller_session_id, seq);
CREATE INDEX IF NOT EXISTS hub_events_worker_seq
	ON hub_events(worker_id, seq);`;

interface RawWorkerRow {
	worker_id: string;
	host_id: string;
	backend: HubWorkerBackend;
	terminal_id: string;
	process_pid: number;
	process_created_ms: number | null;
	process_gen: string;
	harness: HubWorkerHarness;
	harness_session_id: string | null;
	controller_session_id: string;
	controller_host_id: string | null;
	name: string;
	board_id: string | null;
	board_thread_id: string | null;
	board_session_ref: string | null;
	watch: number;
	state: HubWorkerState;
	latest_reply: string | null;
	latest_reply_seq: number;
	latest_reply_watched?: number;
	bind_token_hash?: string | null;
	latest_stop_reason: string | null;
	created_at: string;
	updated_at: string;
}

interface RawTaskRow {
	task_id: string;
	worker_id: string;
	task_token_hash: string;
	state: HubTaskState;
	summary: string | null;
	created_at: string;
	settled_at: string | null;
	created_seq: number;
	settled_seq: number | null;
}

interface RawInboxRow {
	seq: number;
	worker_id: string;
	kind: HubInboxKind;
	sender: string;
	body: string;
	task_id: string | null;
	task_token: string | null;
	created_at: string;
}

interface RawEventRow {
	seq: number;
	kind: HubEventKind;
	worker_id: string | null;
	controller_session_id: string | null;
	board_id: string | null;
	payload: string;
	created_at: string;
}

function toTaskView(row: RawTaskRow): HubWorkerTaskView {
	return {
		task_id: row.task_id,
		worker_id: row.worker_id,
		state: row.state,
		...(row.summary !== null ? { summary: row.summary } : {}),
		created_at: row.created_at,
		...(row.settled_at !== null ? { settled_at: row.settled_at } : {}),
		created_seq: row.created_seq,
		...(row.settled_seq !== null ? { settled_seq: row.settled_seq } : {}),
	};
}

function parseJsonObject(raw: string): Record<string, unknown> {
	try {
		const parsed: unknown = JSON.parse(raw);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
			return parsed as Record<string, unknown>;
	} catch {
		// Corrupted metadata falls back to empty object.
	}
	return {};
}

function parseSender(raw: string): Record<string, string> {
	const objVal = parseJsonObject(raw);
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(objVal)) {
		if (typeof v === "string") out[k] = v;
	}
	return out;
}

/** Pure Stop continuation policy: only AGY Stop hooks continue in-process for actual inbox updates, at most once on normal termination. Board-only updates defer to controller swarm eligibility. */
export function shouldContinueOnStop(params: {
	harness?: HubWorkerHarness;
	continuationActive?: boolean;
	terminationReason?: string;
	pendingInboxCount: number;
	pendingBoardCount: number;
}): { shouldContinue: boolean; reason?: string } {
	if (params.harness !== undefined && params.harness !== "agy")
		return { shouldContinue: false };
	if (params.continuationActive === true) return { shouldContinue: false };
	if (
		params.terminationReason !== undefined &&
		NON_CONTINUABLE_STOP_REASONS.has(params.terminationReason)
	)
		return { shouldContinue: false };
	if (params.pendingInboxCount <= 0) return { shouldContinue: false };
	return {
		shouldContinue: true,
		reason: `Pending Agent Comms updates: ${params.pendingInboxCount} worker update(s).`,
	};
}

/**
 * Additive SQLite worker/assignment hub backed by BoardStore's database.
 * Read-only callers never create tables or mutate files.
 */
export class WorkerHubStore {
	private readonly db: DatabaseSync;
	private readonly sessions: BoardSessionInbox;
	private tablePresent: boolean | undefined;

	constructor(db: DatabaseSync, sessions: BoardSessionInbox) {
		this.db = db;
		this.sessions = sessions;
	}

	resetTableCache(): void {
		if (this.tablePresent === false) this.tablePresent = undefined;
	}

	get available(): boolean {
		if (this.tablePresent !== undefined) return this.tablePresent;
		this.tablePresent = Boolean(
			this.db
				.prepare(
					"SELECT 1 FROM sqlite_master WHERE type='table' AND name='hub_workers'",
				)
				.get(),
		);
		return this.tablePresent;
	}

	private ensureSchema(): void {
		if (!this.available) {
			this.db.exec(SCHEMA);
			this.tablePresent = true;
			return;
		}
		const cols = new Set(
			(
				this.db
					.prepare("PRAGMA table_info(hub_workers)")
					.all() as unknown as Array<{ name: string }>
			).map((c) => c.name),
		);
		if (!cols.has("latest_reply_watched")) {
			this.db.exec(
				"ALTER TABLE hub_workers ADD COLUMN latest_reply_watched INTEGER NOT NULL DEFAULT 1",
			);
		}
		if (!cols.has("bind_token_hash")) {
			this.db.exec("ALTER TABLE hub_workers ADD COLUMN bind_token_hash TEXT");
		}
	}

	private one<T>(sql: string, ...args: SQLInputValue[]): T | undefined {
		return this.db.prepare(sql).get(...args) as T | undefined;
	}

	private appendEvent(params: {
		kind: HubEventKind;
		workerId?: string;
		controllerSessionId?: string;
		boardId?: string;
		payload: Record<string, unknown>;
		now?: string;
	}): number {
		const info = this.db
			.prepare(
				`INSERT INTO hub_events (kind, worker_id, controller_session_id, board_id, payload, created_at)
				VALUES (?, ?, ?, ?, ?, ?)`,
			)
			.run(
				params.kind,
				params.workerId ?? null,
				params.controllerSessionId ?? null,
				params.boardId ?? null,
				JSON.stringify(params.payload),
				params.now ?? minuteTimestamp(),
			);
		return Number(info.lastInsertRowid);
	}

	private pendingInboxCount(workerId: string): number {
		const row = this.db
			.prepare(
				"SELECT COUNT(*) AS cnt FROM hub_worker_inbox WHERE worker_id=? AND claimed_at IS NULL",
			)
			.get(workerId) as { cnt: number } | undefined;
		return Number(row?.cnt ?? 0);
	}

	private pendingBoardCount(row: RawWorkerRow): number {
		if (!row.board_id || !row.board_session_ref) return 0;
		try {
			return this.sessions.pendingCount(
				row.board_id,
				row.board_session_ref,
				true,
			);
		} catch {
			return 0;
		}
	}

	private activeTask(workerId: string): HubWorkerTaskView | undefined {
		const row = this.db
			.prepare(
				"SELECT * FROM hub_worker_tasks WHERE worker_id=? AND state='active'",
			)
			.get(workerId) as RawTaskRow | undefined;
		return row ? toTaskView(row) : undefined;
	}

	private hydrateWorker(row: RawWorkerRow): HubWorkerRecord {
		const activeTask = this.activeTask(row.worker_id);
		return {
			worker_id: row.worker_id,
			host_id: row.host_id,
			backend: row.backend,
			terminal_id: row.terminal_id,
			pid: row.process_pid,
			...(row.process_created_ms !== null
				? { created_ms: row.process_created_ms }
				: {}),
			process_gen: row.process_gen,
			harness: row.harness,
			...(row.harness_session_id !== null
				? { harness_session_id: row.harness_session_id }
				: {}),
			controller_session_id: row.controller_session_id,
			...(row.controller_host_id !== null
				? { controller_host_id: row.controller_host_id }
				: {}),
			name: row.name,
			...(row.board_id !== null ? { board_id: row.board_id } : {}),
			...(row.board_thread_id !== null
				? { board_thread_id: row.board_thread_id }
				: {}),
			...(row.board_session_ref !== null
				? { board_session_ref: row.board_session_ref }
				: {}),
			watch: row.watch !== 0,
			state: row.state,
			...(row.latest_reply !== null ? { latest_reply: row.latest_reply } : {}),
			latest_reply_seq: row.latest_reply_seq,
			latest_reply_watched: (row.latest_reply_watched ?? 1) !== 0,
			...(row.latest_stop_reason !== null
				? { latest_stop_reason: row.latest_stop_reason }
				: {}),
			...(activeTask ? { active_task: activeTask } : {}),
			pending_inbox_count: this.pendingInboxCount(row.worker_id),
			pending_board_count: this.pendingBoardCount(row),
			created_at: row.created_at,
			updated_at: row.updated_at,
		};
	}

	private maybeEnrollBoard(
		boardId: string | null,
		boardThreadId: string | null,
		harness: HubWorkerHarness,
		harnessSessionId: string | null,
	): string | undefined {
		if (!boardId || !harnessSessionId) return undefined;
		const boardExists = this.db
			.prepare("SELECT 1 FROM boards WHERE board_id=?")
			.get(boardId);
		if (!boardExists) return undefined;
		const boardHost = hubHarnessToBoardHost(harness);
		const ref = boardSessionRef(
			boardId,
			boardHost,
			hubBoardSessionId(harness, harnessSessionId),
		);
		this.sessions.enroll(boardId, ref, boardHost);
		if (boardThreadId) {
			this.db
				.prepare(
					`INSERT INTO subscriptions (board_id, target, agent, enabled)
					VALUES (?, ?, ?, 1)
					ON CONFLICT(board_id, target, agent) DO UPDATE SET enabled=1`,
				)
				.run(boardId, `thread:${boardThreadId}`, ref);
		}
		return ref;
	}

	private resolveActiveWorker(lookup: {
		worker_id?: string;
		harness?: HubWorkerHarness;
		harness_session_id?: string;
	}): RawWorkerRow | undefined {
		if (!this.available) return undefined;
		if (lookup.worker_id) {
			const row = this.db
				.prepare(
					"SELECT * FROM hub_workers WHERE worker_id=? AND state='active'",
				)
				.get(lookup.worker_id) as RawWorkerRow | undefined;
			if (!row) return undefined;
			if (lookup.harness && row.harness !== lookup.harness) return undefined;
			if (lookup.harness_session_id && row.harness_session_id !== null) {
				const normalized = normalizeHarnessSessionId(
					row.harness,
					lookup.harness_session_id,
				);
				if (row.harness_session_id !== normalized) return undefined;
			}
			return row;
		}
		if (lookup.harness && lookup.harness_session_id) {
			const normalized = normalizeHarnessSessionId(
				lookup.harness,
				lookup.harness_session_id,
			);
			return this.db
				.prepare(
					"SELECT * FROM hub_workers WHERE harness=? AND harness_session_id=? AND state='active'",
				)
				.get(lookup.harness, normalized) as RawWorkerRow | undefined;
		}
		return undefined;
	}

	peekBindTarget(input: unknown): {
		found: boolean;
		needsWrite: boolean;
		worker?: HubWorkerRecord;
	} {
		const parsed = bindWorkerValidator.validate(input);
		if (!parsed.ok) throw new Error("Invalid Hub worker bind request");
		const req = parsed.value;
		const normalizedSessionId = normalizeHarnessSessionId(
			req.harness,
			req.harness_session_id,
		);
		assertCleanToken(normalizedSessionId, "harness_session_id");
		if (!this.available) return { found: false, needsWrite: false };
		let target: RawWorkerRow | undefined;
		if (req.worker_id) {
			target = this.resolveActiveWorker({
				worker_id: req.worker_id,
				harness: req.harness,
			});
		} else if (req.host_id && req.backend && req.terminal_id) {
			target = this.db
				.prepare(
					"SELECT * FROM hub_workers WHERE host_id=? AND backend=? AND terminal_id=? AND harness=? AND state='active'",
				)
				.get(req.host_id, req.backend, req.terminal_id, req.harness) as
				| RawWorkerRow
				| undefined;
		} else {
			target = this.resolveActiveWorker({
				harness: req.harness,
				harness_session_id: normalizedSessionId,
			});
		}
		if (!target) return { found: false, needsWrite: false };
		const needsBoardEnroll =
			req.enroll_board !== false &&
			target.board_id !== null &&
			target.board_session_ref === null;
		const needsWrite =
			target.harness_session_id !== normalizedSessionId || needsBoardEnroll;
		return {
			found: true,
			needsWrite,
			worker: this.hydrateWorker(target),
		};
	}

	hasStopTarget(input: unknown): boolean {
		const parsed = stopPeekValidator.validate(input);
		if (!parsed.ok) throw new Error("Invalid Hub stop-peek request");
		const req = parsed.value;
		if (!req.worker_id && !(req.harness && req.harness_session_id))
			throw new Error("worker_id or (harness, harness_session_id) is required");
		return this.resolveActiveWorker(req) !== undefined;
	}

	private settleWorkerExitInternal(
		row: RawWorkerRow,
		reason: string,
		now: string,
	): { settledTask?: HubWorkerTaskView; eventSeq: number } {
		let settledTask: HubWorkerTaskView | undefined;
		const active = this.db
			.prepare(
				"SELECT * FROM hub_worker_tasks WHERE worker_id=? AND state='active'",
			)
			.get(row.worker_id) as RawTaskRow | undefined;
		if (active) {
			const taskEventSeq = this.appendEvent({
				kind: "task_settled",
				workerId: row.worker_id,
				controllerSessionId: row.controller_session_id,
				...(row.board_id ? { boardId: row.board_id } : {}),
				payload: {
					worker_id: row.worker_id,
					task_id: active.task_id,
					status: "exited",
					summary: reason,
					name: row.name,
					harness: row.harness,
					terminal_id: row.terminal_id,
					host_id: row.host_id,
					backend: row.backend,
				},
				now,
			});
			this.db
				.prepare(
					"UPDATE hub_worker_tasks SET state='exited', summary=?, settled_at=?, settled_seq=? WHERE task_id=?",
				)
				.run(reason, now, taskEventSeq, active.task_id);
			settledTask = {
				task_id: active.task_id,
				worker_id: active.worker_id,
				state: "exited",
				summary: reason,
				created_at: active.created_at,
				settled_at: now,
				created_seq: active.created_seq,
				settled_seq: taskEventSeq,
			};
		}
		this.db
			.prepare(
				"UPDATE hub_worker_inbox SET claimed_at=COALESCE(claimed_at, ?), task_token=NULL WHERE worker_id=? AND (claimed_at IS NULL OR task_token IS NOT NULL)",
			)
			.run(now, row.worker_id);
		this.db
			.prepare(
				"UPDATE hub_workers SET state='exited', updated_at=? WHERE worker_id=?",
			)
			.run(now, row.worker_id);
		const eventSeq = this.appendEvent({
			kind: "worker_exited",
			workerId: row.worker_id,
			controllerSessionId: row.controller_session_id,
			...(row.board_id ? { boardId: row.board_id } : {}),
			payload: {
				worker_id: row.worker_id,
				name: row.name,
				harness: row.harness,
				terminal_id: row.terminal_id,
				host_id: row.host_id,
				backend: row.backend,
				reason,
				...(settledTask ? { task_id: settledTask.task_id } : {}),
			},
			now,
		});
		return { ...(settledTask ? { settledTask } : {}), eventSeq };
	}

	register(input: unknown): RegisterHubWorkerResult {
		const parsed = registerWorkerValidator.validate(input);
		if (!parsed.ok) throw new Error("Invalid Hub worker registration request");
		const req = parsed.value;
		assertCleanToken(req.host_id, "host_id");
		assertCleanToken(req.terminal_id, "terminal_id");
		assertCleanToken(req.controller_session_id, "controller_session_id");
		assertCleanToken(req.name, "name");
		if (req.board_thread_id && !req.board_id)
			throw new Error("board_thread_id requires board_id");
		const harnessSessionId =
			req.harness_session_id !== undefined
				? normalizeHarnessSessionId(req.harness, req.harness_session_id)
				: null;
		if (harnessSessionId !== null)
			assertCleanToken(harnessSessionId, "harness_session_id");

		this.ensureSchema();
		const now = minuteTimestamp();
		const processGen = makeProcessGen(req.pid, req.created_ms);

		const existing = this.db
			.prepare(
				"SELECT * FROM hub_workers WHERE host_id=? AND backend=? AND terminal_id=? AND process_gen=?",
			)
			.get(req.host_id, req.backend, req.terminal_id, processGen) as
			| RawWorkerRow
			| undefined;
		if (existing) {
			if (existing.state !== "active")
				throw new Error("Worker generation already exited");
			if (existing.controller_session_id !== req.controller_session_id)
				throw new Error("Worker generation belongs to a different controller");
			if (existing.harness !== req.harness)
				throw new Error("Worker generation harness mismatch");
			if (
				harnessSessionId !== null &&
				existing.harness_session_id !== null &&
				existing.harness_session_id !== harnessSessionId
			)
				throw new Error(
					"Worker generation is already bound to a different harness session",
				);
			if (
				harnessSessionId !== null &&
				existing.harness_session_id === null &&
				(existing.bind_token_hash ?? null) !== null
			)
				throw new Error(
					"Unbound worker requires authenticated bindSession with bind_token",
				);
			if (
				req.board_id !== undefined &&
				existing.board_id !== null &&
				existing.board_id !== req.board_id
			)
				throw new Error(
					"Worker generation is already bound to a different board",
				);
			const nextSessionId = harnessSessionId ?? existing.harness_session_id;
			if (nextSessionId !== null) {
				const conflict = this.db
					.prepare(
						"SELECT worker_id FROM hub_workers WHERE harness=? AND harness_session_id=? AND state='active' AND worker_id<>?",
					)
					.get(existing.harness, nextSessionId, existing.worker_id) as
					| { worker_id: string }
					| undefined;
				if (conflict)
					throw new Error(
						"Harness session is already bound to another active worker",
					);
			}
			const nextBoardId = req.board_id ?? existing.board_id;
			const nextThreadId = req.board_thread_id ?? existing.board_thread_id;
			const nextWatch =
				req.watch !== undefined ? (req.watch ? 1 : 0) : existing.watch;
			const needsBoardSync =
				existing.board_session_ref === null ||
				nextBoardId !== existing.board_id ||
				nextThreadId !== existing.board_thread_id;
			const enrolledRef = needsBoardSync
				? (this.maybeEnrollBoard(
						nextBoardId,
						nextThreadId,
						existing.harness,
						nextSessionId,
					) ?? existing.board_session_ref)
				: existing.board_session_ref;
			const changed =
				nextSessionId !== existing.harness_session_id ||
				nextBoardId !== existing.board_id ||
				nextThreadId !== existing.board_thread_id ||
				enrolledRef !== existing.board_session_ref ||
				nextWatch !== existing.watch;
			let eventSeq = this.latestEventSeq();
			if (changed) {
				this.db
					.prepare(
						`UPDATE hub_workers
						SET harness_session_id=?, board_id=?, board_thread_id=?, board_session_ref=?, watch=?, updated_at=?
						WHERE worker_id=?`,
					)
					.run(
						nextSessionId,
						nextBoardId,
						nextThreadId,
						enrolledRef,
						nextWatch,
						now,
						existing.worker_id,
					);
				eventSeq = this.appendEvent({
					kind: "worker_updated",
					workerId: existing.worker_id,
					controllerSessionId: existing.controller_session_id,
					...(nextBoardId ? { boardId: nextBoardId } : {}),
					payload: {
						worker_id: existing.worker_id,
						...(nextSessionId ? { harness_session_id: nextSessionId } : {}),
						...(nextThreadId ? { board_thread_id: nextThreadId } : {}),
						watch: nextWatch !== 0,
					},
					now,
				});
			}
			const updated = this.one<RawWorkerRow>(
				"SELECT * FROM hub_workers WHERE worker_id=?",
				existing.worker_id,
			)!;
			return {
				worker: this.hydrateWorker(updated),
				created: false,
				superseded_worker_ids: [],
				event_seq: eventSeq,
			};
		}

		const supersededIds: string[] = [];
		const activeInSlot = this.db
			.prepare(
				"SELECT * FROM hub_workers WHERE host_id=? AND backend=? AND terminal_id=? AND state='active'",
			)
			.all(
				req.host_id,
				req.backend,
				req.terminal_id,
			) as unknown as RawWorkerRow[];
		// Check cross-slot harness session conflict before mutating, exempting the slot being superseded.
		if (harnessSessionId !== null) {
			const slotIds = new Set(activeInSlot.map((w) => w.worker_id));
			const conflict = this.db
				.prepare(
					"SELECT worker_id FROM hub_workers WHERE harness=? AND harness_session_id=? AND state='active'",
				)
				.get(req.harness, harnessSessionId) as
				| { worker_id: string }
				| undefined;
			if (conflict && !slotIds.has(conflict.worker_id))
				throw new Error(
					"Harness session is already bound to another active worker",
				);
		}
		for (const stale of activeInSlot) {
			this.settleWorkerExitInternal(
				stale,
				"Superseded by newer worker generation.",
				now,
			);
			supersededIds.push(stale.worker_id);
		}

		const workerId = req.worker_id ?? randomUUID();
		const bindToken =
			harnessSessionId === null ? randomBytes(32).toString("hex") : undefined;
		const bindTokenHash = bindToken ? sha256Hex(bindToken) : null;
		const boardSessionRefVal =
			this.maybeEnrollBoard(
				req.board_id ?? null,
				req.board_thread_id ?? null,
				req.harness,
				harnessSessionId,
			) ?? null;

		this.db
			.prepare(
				`INSERT INTO hub_workers (
					worker_id, host_id, backend, terminal_id, process_pid, process_created_ms,
					process_gen, harness, harness_session_id, controller_session_id,
					controller_host_id, name, board_id, board_thread_id, board_session_ref,
					watch, state, latest_reply, latest_reply_seq, latest_stop_reason,
						latest_reply_watched, bind_token_hash, created_at, updated_at
					) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL, 0, NULL, 1, ?, ?, ?)`,
			)
			.run(
				workerId,
				req.host_id,
				req.backend,
				req.terminal_id,
				req.pid,
				req.created_ms ?? null,
				processGen,
				req.harness,
				harnessSessionId,
				req.controller_session_id,
				req.controller_host_id ?? null,
				req.name,
				req.board_id ?? null,
				req.board_thread_id ?? null,
				boardSessionRefVal,
				req.watch === false ? 0 : 1,
				bindTokenHash,
				now,
				now,
			);

		const eventSeq = this.appendEvent({
			kind: "worker_registered",
			workerId,
			controllerSessionId: req.controller_session_id,
			...(req.board_id ? { boardId: req.board_id } : {}),
			payload: {
				worker_id: workerId,
				host_id: req.host_id,
				backend: req.backend,
				terminal_id: req.terminal_id,
				process_gen: processGen,
				harness: req.harness,
				...(harnessSessionId ? { harness_session_id: harnessSessionId } : {}),
				name: req.name,
				...(req.board_thread_id
					? { board_thread_id: req.board_thread_id }
					: {}),
				watch: req.watch !== false,
			},
			now,
		});

		const createdRow = this.one<RawWorkerRow>(
			"SELECT * FROM hub_workers WHERE worker_id=?",
			workerId,
		)!;
		return {
			worker: this.hydrateWorker(createdRow),
			created: true,
			superseded_worker_ids: supersededIds,
			event_seq: eventSeq,
			...(bindToken ? { bind_token: bindToken } : {}),
		};
	}

	bindSession(input: unknown): BindHubWorkerResult {
		const parsed = bindWorkerValidator.validate(input);
		if (!parsed.ok) throw new Error("Invalid Hub worker bind request");
		const req = parsed.value;
		const normalizedSessionId = normalizeHarnessSessionId(
			req.harness,
			req.harness_session_id,
		);
		assertCleanToken(normalizedSessionId, "harness_session_id");
		if (!this.available) return { found: false, bound: false };
		this.ensureSchema();

		let target: RawWorkerRow | undefined;
		if (req.worker_id) {
			target = this.resolveActiveWorker({
				worker_id: req.worker_id,
				harness: req.harness,
			});
		} else if (req.host_id && req.backend && req.terminal_id) {
			target = this.db
				.prepare(
					"SELECT * FROM hub_workers WHERE host_id=? AND backend=? AND terminal_id=? AND harness=? AND state='active'",
				)
				.get(req.host_id, req.backend, req.terminal_id, req.harness) as
				| RawWorkerRow
				| undefined;
		} else {
			target = this.resolveActiveWorker({
				harness: req.harness,
				harness_session_id: normalizedSessionId,
			});
		}
		if (!target) return { found: false, bound: false };

		if (
			target.harness_session_id !== null &&
			target.harness_session_id !== normalizedSessionId
		)
			throw new Error("Worker is already bound to a different harness session");

		const requiredBindHash = target.bind_token_hash ?? null;
		if (target.harness_session_id === null && requiredBindHash !== null) {
			if (!req.bind_token) throw new Error("Missing bind token");
			const providedHash = Buffer.from(sha256Hex(req.bind_token), "hex");
			const expectedHash = Buffer.from(requiredBindHash, "hex");
			if (
				providedHash.length !== expectedHash.length ||
				!timingSafeEqual(providedHash, expectedHash)
			)
				throw new Error("Invalid bind token");
		}

		const conflict = this.db
			.prepare(
				"SELECT worker_id FROM hub_workers WHERE harness=? AND harness_session_id=? AND state='active' AND worker_id<>?",
			)
			.get(req.harness, normalizedSessionId, target.worker_id) as
			| { worker_id: string }
			| undefined;
		if (conflict)
			throw new Error(
				"Harness session is already bound to another active worker",
			);

		const enrollBoard = req.enroll_board !== false;
		const boardRef =
			target.board_session_ref ??
			(enrollBoard
				? this.maybeEnrollBoard(
						target.board_id,
						target.board_thread_id,
						target.harness,
						normalizedSessionId,
					)
				: undefined) ??
			null;

		const changed =
			target.harness_session_id !== normalizedSessionId ||
			target.board_session_ref !== boardRef;
		if (!changed) {
			return {
				found: true,
				worker: this.hydrateWorker(target),
				bound: false,
				event_seq: this.latestEventSeq(),
			};
		}

		const now = minuteTimestamp();
		this.db
			.prepare(
				"UPDATE hub_workers SET harness_session_id=?, board_session_ref=?, bind_token_hash=NULL, updated_at=? WHERE worker_id=?",
			)
			.run(normalizedSessionId, boardRef, now, target.worker_id);

		const eventSeq = this.appendEvent({
			kind: "worker_bound",
			workerId: target.worker_id,
			controllerSessionId: target.controller_session_id,
			...(target.board_id ? { boardId: target.board_id } : {}),
			payload: {
				worker_id: target.worker_id,
				harness: target.harness,
				harness_session_id: normalizedSessionId,
				...(boardRef ? { board_session_ref: boardRef } : {}),
			},
			now,
		});
		const updated = this.one<RawWorkerRow>(
			"SELECT * FROM hub_workers WHERE worker_id=?",
			target.worker_id,
		)!;
		return {
			found: true,
			worker: this.hydrateWorker(updated),
			bound: true,
			event_seq: eventSeq,
		};
	}

	setWatch(input: unknown): { worker: HubWorkerRecord; event_seq: number } {
		const parsed = watchWorkerValidator.validate(input);
		if (!parsed.ok) throw new Error("Invalid Hub worker watch request");
		const req = parsed.value;
		if (!this.available) throw new Error("Worker not found");
		const row = this.db
			.prepare("SELECT * FROM hub_workers WHERE worker_id=?")
			.get(req.worker_id) as RawWorkerRow | undefined;
		if (!row) throw new Error("Worker not found");
		if (row.state !== "active") {
			if (req.watch) throw new Error("Worker has already exited");
			if (
				req.controller_session_id !== undefined &&
				row.controller_session_id !== req.controller_session_id
			)
				throw new Error("Controller does not own this worker");
			if (row.watch === 0) {
				return {
					worker: this.hydrateWorker(row),
					event_seq: this.latestEventSeq(),
				};
			}
			const now = minuteTimestamp();
			this.db
				.prepare(
					"UPDATE hub_workers SET watch=0, updated_at=? WHERE worker_id=?",
				)
				.run(now, row.worker_id);
			const updated = this.one<RawWorkerRow>(
				"SELECT * FROM hub_workers WHERE worker_id=?",
				row.worker_id,
			)!;
			return {
				worker: this.hydrateWorker(updated),
				event_seq: this.latestEventSeq(),
			};
		}
		if (
			req.controller_session_id !== undefined &&
			row.controller_session_id !== req.controller_session_id
		)
			throw new Error("Controller does not own this worker");
		const now = minuteTimestamp();
		this.db
			.prepare("UPDATE hub_workers SET watch=?, updated_at=? WHERE worker_id=?")
			.run(req.watch ? 1 : 0, now, row.worker_id);
		const eventSeq = this.appendEvent({
			kind: "worker_updated",
			workerId: row.worker_id,
			controllerSessionId: row.controller_session_id,
			...(row.board_id ? { boardId: row.board_id } : {}),
			payload: {
				worker_id: row.worker_id,
				watch: req.watch,
			},
			now,
		});
		const updated = this.one<RawWorkerRow>(
			"SELECT * FROM hub_workers WHERE worker_id=?",
			row.worker_id,
		)!;
		return { worker: this.hydrateWorker(updated), event_seq: eventSeq };
	}

	markExited(input: unknown): {
		worker: HubWorkerRecord;
		settled_task?: HubWorkerTaskView;
		already_exited: boolean;
		event_seq: number;
	} {
		const parsed = exitWorkerValidator.validate(input);
		if (!parsed.ok) throw new Error("Invalid Hub worker exit request");
		const req = parsed.value;
		if (!this.available) throw new Error("Worker not found");
		const row = this.db
			.prepare("SELECT * FROM hub_workers WHERE worker_id=?")
			.get(req.worker_id) as RawWorkerRow | undefined;
		if (!row) throw new Error("Worker not found");
		if (
			req.controller_session_id !== undefined &&
			row.controller_session_id !== req.controller_session_id
		)
			throw new Error("Controller does not own this worker");
		if (row.state === "exited") {
			return {
				worker: this.hydrateWorker(row),
				already_exited: true,
				event_seq: this.latestEventSeq(),
			};
		}
		const now = minuteTimestamp();
		const { settledTask, eventSeq } = this.settleWorkerExitInternal(
			row,
			req.reason ?? "Worker exited before completing task.",
			now,
		);
		const updated = this.one<RawWorkerRow>(
			"SELECT * FROM hub_workers WHERE worker_id=?",
			row.worker_id,
		)!;
		return {
			worker: this.hydrateWorker(updated),
			...(settledTask ? { settled_task: settledTask } : {}),
			already_exited: false,
			event_seq: eventSeq,
		};
	}

	enqueueInbox(input: unknown): {
		worker_id: string;
		inbox_seq: number;
		pending_inbox_count: number;
		event_seq: number;
	} {
		const parsed = enqueueInboxValidator.validate(input);
		if (!parsed.ok) throw new Error("Invalid Hub worker inbox request");
		const req = parsed.value;
		assertBodySize(req.body, "Inbox message body");
		if (!this.available) throw new Error("Worker not found");
		const row = this.db
			.prepare("SELECT * FROM hub_workers WHERE worker_id=?")
			.get(req.worker_id) as RawWorkerRow | undefined;
		if (!row) throw new Error("Worker not found");
		if (row.state !== "active") throw new Error("Worker has already exited");
		if (
			req.controller_session_id !== undefined &&
			row.controller_session_id !== req.controller_session_id
		)
			throw new Error("Controller does not own this worker");

		const now = minuteTimestamp();
		const kind = req.kind ?? "message";
		const info = this.db
			.prepare(
				`INSERT INTO hub_worker_inbox (worker_id, kind, sender, body, task_id, task_token, created_at, claimed_at)
				VALUES (?, ?, ?, ?, NULL, NULL, ?, NULL)`,
			)
			.run(
				row.worker_id,
				kind,
				JSON.stringify(req.sender ?? {}),
				req.body,
				now,
			);
		const inboxSeq = Number(info.lastInsertRowid);
		const pendingCount = this.pendingInboxCount(row.worker_id);
		const eventSeq = this.appendEvent({
			kind: "worker_inbox_enqueued",
			workerId: row.worker_id,
			controllerSessionId: row.controller_session_id,
			...(row.board_id ? { boardId: row.board_id } : {}),
			payload: {
				worker_id: row.worker_id,
				inbox_seq: inboxSeq,
				kind,
				pending_inbox_count: pendingCount,
			},
			now,
		});
		return {
			worker_id: row.worker_id,
			inbox_seq: inboxSeq,
			pending_inbox_count: pendingCount,
			event_seq: eventSeq,
		};
	}

	peekInboxState(input: unknown): {
		found: boolean;
		worker_id?: string;
		pending_inbox_count: number;
		pending_board_count: number;
		worker?: RawWorkerRow;
	} {
		const parsed = claimInboxValidator.validate(input);
		if (!parsed.ok) throw new Error("Invalid Hub inbox lookup request");
		const req = parsed.value;
		if (!req.worker_id && !(req.harness && req.harness_session_id))
			throw new Error("worker_id or (harness, harness_session_id) is required");
		if (this.available) this.ensureSchema();
		const row = this.resolveActiveWorker(req);
		if (!row)
			return { found: false, pending_inbox_count: 0, pending_board_count: 0 };
		const pendingInbox = this.pendingInboxCount(row.worker_id);
		const pendingBoard = this.pendingBoardCount(row);
		return {
			found: true,
			worker_id: row.worker_id,
			pending_inbox_count: pendingInbox,
			pending_board_count: pendingBoard,
			worker: row,
		};
	}

	claimInbox(input: unknown): ClaimHubWorkerInboxResult {
		const parsed = claimInboxValidator.validate(input);
		if (!parsed.ok) throw new Error("Invalid Hub inbox claim request");
		const req = parsed.value;
		if (!req.worker_id && !(req.harness && req.harness_session_id))
			throw new Error("worker_id or (harness, harness_session_id) is required");
		const row = this.resolveActiveWorker(req);
		if (!row) return { found: false, items: [], has_more: false };

		const limit = req.limit ?? DEFAULT_CLAIM_LIMIT;
		const rows = this.db
			.prepare(
				`SELECT seq, worker_id, kind, sender, body, task_id, task_token, created_at
				FROM hub_worker_inbox
				WHERE worker_id=? AND claimed_at IS NULL
				ORDER BY seq ASC LIMIT ?`,
			)
			.all(row.worker_id, limit + 1) as unknown as RawInboxRow[];
		const hasMore = rows.length > limit;
		const page = rows.slice(0, limit);
		if (page.length > 0) {
			const now = minuteTimestamp();
			const seqs = page.map((item) => item.seq);
			this.db
				.prepare(
					`UPDATE hub_worker_inbox
					SET claimed_at=?, task_token=NULL
					WHERE worker_id=? AND seq IN (SELECT value FROM json_each(?))`,
				)
				.run(now, row.worker_id, JSON.stringify(seqs));
		}
		return {
			found: true,
			worker_id: row.worker_id,
			name: row.name,
			harness: row.harness,
			...(row.board_id !== null ? { board_id: row.board_id } : {}),
			...(row.board_thread_id !== null
				? { board_thread_id: row.board_thread_id }
				: {}),
			...(row.board_session_ref !== null
				? { board_session_ref: row.board_session_ref }
				: {}),
			items: page.map((item) => ({
				seq: item.seq,
				worker_id: item.worker_id,
				kind: item.kind,
				sender: parseSender(item.sender),
				body: item.body,
				...(item.task_id !== null ? { task_id: item.task_id } : {}),
				...(item.task_token !== null ? { task_token: item.task_token } : {}),
				created_at: item.created_at,
			})),
			has_more: hasMore,
		};
	}

	stopPeek(input: unknown): StopPeekHubWorkerResult {
		const parsed = stopPeekValidator.validate(input);
		if (!parsed.ok) throw new Error("Invalid Hub stop-peek request");
		const req = parsed.value;
		if (!req.worker_id && !(req.harness && req.harness_session_id))
			throw new Error("worker_id or (harness, harness_session_id) is required");
		const row = this.resolveActiveWorker(req);
		if (!row) {
			return {
				found: false,
				should_continue: false,
				pending_inbox_count: 0,
				pending_board_count: 0,
				latest_reply_saved: false,
			};
		}

		// Non-consuming peek: never claims inbox or board entries, and never settles tasks.
		const pendingInboxCount = this.pendingInboxCount(row.worker_id);
		const pendingBoardCount = this.pendingBoardCount(row);
		const decision = shouldContinueOnStop({
			harness: row.harness,
			...(req.continuation_active !== undefined
				? { continuationActive: req.continuation_active }
				: {}),
			...(req.termination_reason !== undefined
				? { terminationReason: req.termination_reason }
				: {}),
			pendingInboxCount,
			pendingBoardCount,
		});

		const now = minuteTimestamp();
		const reply =
			req.latest_reply !== undefined && req.latest_reply.length > 0
				? truncateHubReply(req.latest_reply, MAX_PAYLOAD_BYTES)
				: undefined;

		const eventSeq = this.appendEvent({
			kind: "worker_stopped",
			workerId: row.worker_id,
			controllerSessionId: row.controller_session_id,
			...(row.board_id ? { boardId: row.board_id } : {}),
			payload: {
				worker_id: row.worker_id,
				name: row.name,
				harness: row.harness,
				terminal_id: row.terminal_id,
				host_id: row.host_id,
				backend: row.backend,
				watch: row.watch !== 0,
				reply: reply ?? null,
				...(req.termination_reason !== undefined
					? { termination_reason: req.termination_reason }
					: {}),
				should_continue: decision.shouldContinue,
				pending_inbox_count: pendingInboxCount,
				pending_board_count: pendingBoardCount,
				...(row.board_thread_id
					? { board_thread_id: row.board_thread_id }
					: {}),
			},
			now,
		});

		const nextLatestReply = reply !== undefined ? reply : row.latest_reply;
		const nextLatestReplySeq =
			reply !== undefined ? eventSeq : row.latest_reply_seq;
		const nextLatestReplyWatched =
			reply !== undefined ? row.watch : (row.latest_reply_watched ?? 1);
		this.db
			.prepare(
				`UPDATE hub_workers
				SET latest_reply=?, latest_reply_seq=?, latest_reply_watched=?, latest_stop_reason=?, updated_at=?
				WHERE worker_id=?`,
			)
			.run(
				nextLatestReply,
				nextLatestReplySeq,
				nextLatestReplyWatched,
				req.termination_reason ?? null,
				now,
				row.worker_id,
			);

		return {
			found: true,
			worker_id: row.worker_id,
			should_continue: decision.shouldContinue,
			...(decision.reason ? { reason: decision.reason } : {}),
			pending_inbox_count: pendingInboxCount,
			pending_board_count: pendingBoardCount,
			latest_reply_saved: reply !== undefined,
			event_seq: eventSeq,
		};
	}

	createTask(input: unknown): CreateHubWorkerTaskResult {
		const parsed = createTaskValidator.validate(input);
		if (!parsed.ok) throw new Error("Invalid Hub task creation request");
		const req = parsed.value;
		assertBodySize(req.prompt, "Task prompt");
		if (!this.available) throw new Error("Worker not found");
		const row = this.db
			.prepare("SELECT * FROM hub_workers WHERE worker_id=?")
			.get(req.worker_id) as RawWorkerRow | undefined;
		if (!row) throw new Error("Worker not found");
		if (row.state !== "active") throw new Error("Worker has already exited");
		if (
			req.controller_session_id !== undefined &&
			row.controller_session_id !== req.controller_session_id
		)
			throw new Error("Controller does not own this worker");
		if (this.activeTask(row.worker_id))
			throw new Error(
				"Worker already has an active task; wait for completion or send a message update instead",
			);

		const now = minuteTimestamp();
		const taskId = req.task_id ?? randomUUID();
		const taskToken = randomBytes(32).toString("hex");
		const tokenHash = sha256Hex(taskToken);

		const inboxInfo = this.db
			.prepare(
				`INSERT INTO hub_worker_inbox (worker_id, kind, sender, body, task_id, task_token, created_at, claimed_at)
				VALUES (?, 'task', ?, ?, ?, ?, ?, NULL)`,
			)
			.run(
				row.worker_id,
				JSON.stringify(req.sender ?? {}),
				req.prompt,
				taskId,
				taskToken,
				now,
			);
		const inboxSeq = Number(inboxInfo.lastInsertRowid);
		const pendingCount = this.pendingInboxCount(row.worker_id);

		const eventSeq = this.appendEvent({
			kind: "task_created",
			workerId: row.worker_id,
			controllerSessionId: row.controller_session_id,
			...(row.board_id ? { boardId: row.board_id } : {}),
			payload: {
				worker_id: row.worker_id,
				task_id: taskId,
				inbox_seq: inboxSeq,
				pending_inbox_count: pendingCount,
				name: row.name,
				harness: row.harness,
				terminal_id: row.terminal_id,
			},
			now,
		});

		this.db
			.prepare(
				`INSERT INTO hub_worker_tasks (
					task_id, worker_id, task_token_hash, state, summary,
					created_at, settled_at, created_seq, settled_seq
				) VALUES (?, ?, ?, 'active', NULL, ?, NULL, ?, NULL)`,
			)
			.run(taskId, row.worker_id, tokenHash, now, eventSeq);

		return {
			task: {
				task_id: taskId,
				worker_id: row.worker_id,
				state: "active",
				created_at: now,
				created_seq: eventSeq,
			},
			task_token: taskToken,
			inbox_seq: inboxSeq,
			pending_inbox_count: pendingCount,
			event_seq: eventSeq,
		};
	}

	completeTask(input: unknown): CompleteHubWorkerTaskResult {
		const parsed = completeTaskValidator.validate(input);
		if (!parsed.ok) throw new Error("Invalid Hub task completion request");
		const req = parsed.value;
		assertBodySize(req.summary, "Task completion summary");
		if (!this.available) throw new Error("Task not found");

		const task = this.db
			.prepare("SELECT * FROM hub_worker_tasks WHERE task_id=?")
			.get(req.task_id) as RawTaskRow | undefined;
		if (!task) throw new Error("Task not found");

		const providedHash = Buffer.from(sha256Hex(req.task_token), "hex");
		const expectedHash = Buffer.from(task.task_token_hash, "hex");
		if (
			providedHash.length !== expectedHash.length ||
			!timingSafeEqual(providedHash, expectedHash)
		)
			throw new Error("Invalid task token");

		if (task.state !== "active") {
			if (task.state === req.status && task.summary === req.summary) {
				return {
					ok: true,
					task: toTaskView(task),
					duplicate: true,
					event_seq: task.settled_seq ?? task.created_seq,
				};
			}
			throw new Error(`Task already settled as ${task.state}`);
		}

		const worker = this.db
			.prepare("SELECT * FROM hub_workers WHERE worker_id=?")
			.get(task.worker_id) as RawWorkerRow | undefined;
		const now = minuteTimestamp();
		const eventSeq = this.appendEvent({
			kind: "task_settled",
			workerId: task.worker_id,
			...(worker ? { controllerSessionId: worker.controller_session_id } : {}),
			...(worker?.board_id ? { boardId: worker.board_id } : {}),
			payload: {
				worker_id: task.worker_id,
				task_id: task.task_id,
				status: req.status,
				summary: req.summary,
				...(worker
					? {
							name: worker.name,
							harness: worker.harness,
							terminal_id: worker.terminal_id,
							host_id: worker.host_id,
							backend: worker.backend,
						}
					: {}),
			},
			now,
		});

		this.db
			.prepare(
				"UPDATE hub_worker_inbox SET claimed_at=COALESCE(claimed_at, ?), task_token=NULL WHERE task_id=? AND (claimed_at IS NULL OR task_token IS NOT NULL)",
			)
			.run(now, task.task_id);
		this.db
			.prepare(
				"UPDATE hub_worker_tasks SET state=?, summary=?, settled_at=?, settled_seq=? WHERE task_id=?",
			)
			.run(req.status, req.summary, now, eventSeq, task.task_id);

		const updated = this.one<RawTaskRow>(
			"SELECT * FROM hub_worker_tasks WHERE task_id=?",
			task.task_id,
		)!;
		return {
			ok: true,
			task: toTaskView(updated),
			duplicate: false,
			event_seq: eventSeq,
		};
	}

	getWorker(workerId: string): HubWorkerRecord | undefined {
		if (!this.available) return undefined;
		const row = this.db
			.prepare("SELECT * FROM hub_workers WHERE worker_id=?")
			.get(workerId) as RawWorkerRow | undefined;
		return row ? this.hydrateWorker(row) : undefined;
	}

	getTask(taskId: string): HubWorkerTaskView | undefined {
		if (!this.available) return undefined;
		const row = this.db
			.prepare("SELECT * FROM hub_worker_tasks WHERE task_id=?")
			.get(taskId) as RawTaskRow | undefined;
		return row ? toTaskView(row) : undefined;
	}

	listWorkers(filter: HubWorkerFilter = {}): HubWorkerRecord[] {
		if (!this.available) return [];
		const clauses: string[] = [];
		const args: SQLInputValue[] = [];
		if (filter.worker_id) {
			clauses.push("worker_id=?");
			args.push(filter.worker_id);
		}
		if (filter.controller_session_id) {
			clauses.push("controller_session_id=?");
			args.push(filter.controller_session_id);
		}
		if (filter.host_id) {
			clauses.push("host_id=?");
			args.push(filter.host_id);
		}
		if (filter.backend) {
			clauses.push("backend=?");
			args.push(filter.backend);
		}
		if (filter.harness) {
			clauses.push("harness=?");
			args.push(filter.harness);
		}
		if (filter.harness_session_id) {
			const normalized = filter.harness
				? normalizeHarnessSessionId(filter.harness, filter.harness_session_id)
				: filter.harness_session_id.trim();
			clauses.push("harness_session_id=?");
			args.push(normalized);
		}
		const state = filter.state ?? "active";
		if (state !== "all") {
			clauses.push("state=?");
			args.push(state);
		}
		const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
		const rows = this.db
			.prepare(
				`SELECT * FROM hub_workers ${where} ORDER BY created_at DESC, worker_id ASC`,
			)
			.all(...args) as unknown as RawWorkerRow[];
		return rows.map((row) => this.hydrateWorker(row));
	}

	latestEventSeq(): number {
		if (!this.available) return 0;
		const row = this.db
			.prepare("SELECT COALESCE(MAX(seq), 0) AS seq FROM hub_events")
			.get() as { seq: number } | undefined;
		return Number(row?.seq ?? 0);
	}

	latestBoardPostSeq(boardId?: string): number {
		const row = (
			boardId
				? this.db
						.prepare(
							"SELECT COALESCE(MAX(seq), 0) AS seq FROM posts WHERE board_id=?",
						)
						.get(boardId)
				: this.db
						.prepare("SELECT COALESCE(MAX(seq), 0) AS seq FROM posts")
						.get()
		) as { seq: number } | undefined;
		return Number(row?.seq ?? 0);
	}

	readEventsSince(
		options: {
			after_seq?: number;
			controller_session_id?: string;
			worker_id?: string;
			board_id?: string;
			limit?: number;
		} = {},
	): HubEventsPage {
		const afterSeq = Math.max(0, Math.trunc(options.after_seq ?? 0));
		const limit = Math.min(
			MAX_EVENT_LIMIT,
			Math.max(1, Math.trunc(options.limit ?? DEFAULT_EVENT_LIMIT)),
		);
		const latestBoardSeq = this.latestBoardPostSeq(options.board_id);
		if (!this.available) {
			return {
				events: [],
				latest_event_seq: 0,
				latest_board_seq: latestBoardSeq,
				resync_required: afterSeq > 0,
			};
		}
		const bounds = this.db
			.prepare(
				"SELECT COALESCE(MIN(seq), 0) AS min_seq, COALESCE(MAX(seq), 0) AS max_seq FROM hub_events",
			)
			.get() as { min_seq: number; max_seq: number } | undefined;
		const minSeq = Number(bounds?.min_seq ?? 0);
		const latestEventSeq = Number(bounds?.max_seq ?? 0);
		const resyncRequired =
			(minSeq > 0 && minSeq > afterSeq + 1) || afterSeq > latestEventSeq;

		const clauses = ["seq > ?"];
		const args: SQLInputValue[] = [resyncRequired ? latestEventSeq : afterSeq];
		if (options.controller_session_id) {
			clauses.push("controller_session_id=?");
			args.push(options.controller_session_id);
		}
		if (options.worker_id) {
			clauses.push("worker_id=?");
			args.push(options.worker_id);
		}
		if (options.board_id) {
			clauses.push("board_id=?");
			args.push(options.board_id);
		}
		args.push(limit);

		const rows = this.db
			.prepare(
				`SELECT seq, kind, worker_id, controller_session_id, board_id, payload, created_at
				FROM hub_events
				WHERE ${clauses.join(" AND ")}
				ORDER BY seq ASC LIMIT ?`,
			)
			.all(...args) as unknown as RawEventRow[];

		return {
			events: rows.map((row) => ({
				seq: row.seq,
				kind: row.kind,
				...(row.worker_id !== null ? { worker_id: row.worker_id } : {}),
				...(row.controller_session_id !== null
					? { controller_session_id: row.controller_session_id }
					: {}),
				...(row.board_id !== null ? { board_id: row.board_id } : {}),
				payload: parseJsonObject(row.payload),
				created_at: row.created_at,
			})),
			latest_event_seq: latestEventSeq,
			latest_board_seq: latestBoardSeq,
			resync_required: resyncRequired,
		};
	}
}
