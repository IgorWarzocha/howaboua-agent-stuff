import { createHash, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
	arr,
	bool,
	compile,
	obj,
	oneOf,
	opt,
	type Static,
	str,
} from "@earendil-works/pi-schema";
import { BOARD_ID_PATTERN } from "./client-config.ts";
import type { BoardParams } from "./contract.ts";
import {
	assertCursorKeys,
	BROWSE_PAGE_LIMIT,
	decodeCursor,
	packPage,
	readCursorInt,
} from "./paging.ts";
import { MAX_BROWSE_BYTES } from "./response.ts";
import { minuteTimestamp } from "./shared/timestamps.ts";

const HOSTS = ["antigravity", "claude", "codex", "pi"] as const;
const DELIVERY_BATCH_SIZE = 20;
const UUID = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
const PI_SESSION_PATH =
	/^(?!session(?:\/|$)|external(?:\/|$))[a-zA-Z0-9_-]{1,128}(?:\/[a-zA-Z0-9_-]{1,64})*$/;
export const SESSION_REF =
	/^(?:\/session\/[0-9a-f]{32}|\/(?!session(?:\/|$)|external(?:\/|$))[a-zA-Z0-9_-]{1,128}(?:\/[a-zA-Z0-9_-]{1,64})*)$/;

export class SessionProofVerificationError extends Error {
	readonly _tag = "SessionProofVerificationError" as const;
	readonly boardId: string;
	readonly sessionRef: string;
	constructor(boardId: string, sessionRef: string, reason: string) {
		super(`Session proof verification failed: ${reason}`);
		this.name = "SessionProofVerificationError";
		this.boardId = boardId;
		this.sessionRef = sessionRef;
	}
}

const DeliveryRequestSchema = obj(
	{
		host: opt(oneOf(HOSTS)),
		session_id: opt(str({ minLength: 1, maxLength: 256 })),
		session_ref: opt(str({ minLength: 1, maxLength: 256 })),
		hub_id: opt(str({ minLength: 1, maxLength: 128 })),
		proof: opt(str({ minLength: 1, maxLength: 512 })),
		verify_proof: opt(str({ minLength: 1, maxLength: 512 })),
		direct_only: opt(bool()),
		claim: opt(bool()),
		ack: opt(arr(str({ pattern: UUID }), { maxItems: DELIVERY_BATCH_SIZE })),
		announcement: opt(bool()),
		include_notes: opt(bool()),
		deregister: opt(bool()),
	},
	{ open: false },
);
export type SessionDeliveryRequest = Static<typeof DeliveryRequestSchema>;
const deliveryRequest = compile(DeliveryRequestSchema);

function hasControlChars(value: string | undefined): boolean {
	return value !== undefined && /\p{Cc}/u.test(value);
}

export function parseSessionDeliveryRequest(
	input: unknown,
): SessionDeliveryRequest {
	const parsed = deliveryRequest.validate(input);
	if (!parsed.ok) throw new Error("Invalid Board session delivery request");
	const req = parsed.value;
	if (
		hasControlChars(req.session_id) ||
		hasControlChars(req.session_ref) ||
		hasControlChars(req.hub_id) ||
		hasControlChars(req.proof) ||
		hasControlChars(req.verify_proof) ||
		(req.hub_id !== undefined && !BOARD_ID_PATTERN.test(req.hub_id))
	)
		throw new Error("Invalid Board session delivery request");

	const hasHostSession = req.host !== undefined && req.session_id !== undefined;
	const hasPartialHostSession =
		(req.host !== undefined) !== (req.session_id !== undefined);
	const hasSessionRef = req.session_ref !== undefined;
	if (hasPartialHostSession || hasHostSession === hasSessionRef)
		throw new Error("Invalid Board session delivery request");

	const isVerify = req.verify_proof !== undefined;
	const isDirectOnly = req.direct_only === true;
	const isReadOnly = isVerify || isDirectOnly;
	if (hasSessionRef && (!SESSION_REF.test(req.session_ref!) || !isReadOnly))
		throw new Error("Invalid Board session delivery request");

	if (
		(isVerify &&
			(req.proof !== undefined ||
				req.direct_only !== undefined ||
				req.claim !== undefined ||
				req.ack !== undefined ||
				req.announcement !== undefined ||
				req.include_notes !== undefined ||
				req.deregister !== undefined)) ||
		(isDirectOnly &&
			(req.proof !== undefined ||
				req.claim !== undefined ||
				req.ack !== undefined ||
				req.announcement !== undefined ||
				req.deregister !== undefined)) ||
		(req.claim === true &&
			(req.ack !== undefined || req.deregister === true)) ||
		(req.deregister === true &&
			(req.claim !== undefined ||
				req.ack !== undefined ||
				req.announcement !== undefined ||
				req.include_notes !== undefined ||
				req.proof !== undefined ||
				req.direct_only !== undefined)) ||
		(req.proof !== undefined && req.ack !== undefined)
	)
		throw new Error("Invalid Board session delivery request");
	return req;
}

export function boardSessionRef(
	board: string,
	host: string,
	sessionId: string,
) {
	if (host === "pi" && PI_SESSION_PATH.test(sessionId)) return `/${sessionId}`;
	return `/session/${createHash("sha256")
		.update(JSON.stringify([board, host, sessionId]))
		.digest("hex")
		.slice(0, 32)}`;
}

function hashProof(proof: string): string {
	return createHash("sha256").update(proof, "utf8").digest("hex");
}

function proofMatches(expectedHashHex: string, proof: string): boolean {
	if (!/^[0-9a-f]{64}$/.test(expectedHashHex)) return false;
	const expected = Buffer.from(expectedHashHex, "hex");
	const actual = createHash("sha256").update(proof, "utf8").digest();
	return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// Only session enrollment installs this additive schema. Native Pi writers
// participate through ordinary post inserts and never load this module.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS board_delivery_sessions (
	board_id TEXT NOT NULL, session_ref TEXT NOT NULL, host TEXT NOT NULL,
	created_at TEXT NOT NULL, announced INTEGER NOT NULL DEFAULT 0,
	proof_hash TEXT,
	PRIMARY KEY(board_id,session_ref));
CREATE TABLE IF NOT EXISTS board_session_inbox (
	board_id TEXT NOT NULL, session_ref TEXT NOT NULL, post_seq INTEGER NOT NULL,
	direct INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY(board_id,session_ref,post_seq));
CREATE INDEX IF NOT EXISTS board_session_inbox_post ON board_session_inbox(post_seq);
CREATE TRIGGER IF NOT EXISTS board_session_inbox_insert AFTER INSERT ON posts BEGIN
	INSERT OR IGNORE INTO board_session_inbox (board_id,session_ref,post_seq)
	SELECT NEW.board_id, s.agent, NEW.seq FROM subscriptions s
	JOIN board_delivery_sessions d ON d.board_id=s.board_id AND d.session_ref=s.agent
	WHERE s.board_id=NEW.board_id AND s.enabled=1 AND s.agent<>NEW.author
	AND s.target=CASE WHEN NEW.id=NEW.root THEN 'channel:'||NEW.channel ELSE 'thread:'||NEW.root END;
END;
CREATE TRIGGER IF NOT EXISTS board_session_inbox_delete AFTER DELETE ON posts BEGIN
	DELETE FROM board_session_inbox WHERE post_seq=OLD.seq;
END;`;

export type SessionInboxEntry = {
	message_id: string;
	thread_id: string;
	post_seq: number;
	author: string;
	direct: boolean;
};

export type SessionPage = {
	announcement_pending: boolean;
	session_ref: string;
	results: SessionInboxEntry[];
	has_more: boolean;
};

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
	const rows = db.prepare(`PRAGMA table_info(${table})`).all() as {
		name: string;
	}[];
	return rows.some((row) => row.name === column);
}

export class BoardSessionInbox {
	private readonly db: DatabaseSync;
	private tablePresent: boolean | undefined;
	private proofHashPresent: boolean | undefined;
	private inboxDirectPresent: boolean | undefined;
	constructor(db: DatabaseSync) {
		this.db = db;
	}

	resetTableCache() {
		if (this.tablePresent === false) this.tablePresent = undefined;
		if (this.proofHashPresent === false) this.proofHashPresent = undefined;
		if (this.inboxDirectPresent === false) this.inboxDirectPresent = undefined;
	}

	private get available() {
		if (this.tablePresent !== undefined) return this.tablePresent;
		this.tablePresent = !!this.db
			.prepare(
				"SELECT 1 FROM sqlite_master WHERE type='table' AND name='board_delivery_sessions'",
			)
			.get();
		return this.tablePresent;
	}

	private get hasProofHash() {
		if (!this.available) return false;
		if (this.proofHashPresent !== undefined) return this.proofHashPresent;
		this.proofHashPresent = hasColumn(
			this.db,
			"board_delivery_sessions",
			"proof_hash",
		);
		return this.proofHashPresent;
	}

	private get hasInboxDirect() {
		if (!this.available) return false;
		if (this.inboxDirectPresent !== undefined) return this.inboxDirectPresent;
		this.inboxDirectPresent = hasColumn(
			this.db,
			"board_session_inbox",
			"direct",
		);
		return this.inboxDirectPresent;
	}

	private ensureSchema() {
		if (!this.available) {
			this.db.exec(SCHEMA);
			this.tablePresent = true;
			this.proofHashPresent = true;
			this.inboxDirectPresent = true;
			return;
		}
		if (!this.hasProofHash) {
			this.db.exec(
				"ALTER TABLE board_delivery_sessions ADD COLUMN proof_hash TEXT",
			);
			this.proofHashPresent = true;
		}
		this.ensureInboxDirectColumn();
	}

	private ensureInboxDirectColumn() {
		if (!this.available || this.hasInboxDirect) return;
		this.db.exec(
			"ALTER TABLE board_session_inbox ADD COLUMN direct INTEGER NOT NULL DEFAULT 0",
		);
		this.inboxDirectPresent = true;
	}

	hasSession(board: string, ref: string) {
		return (
			this.available &&
			!!this.db
				.prepare(
					"SELECT 1 FROM board_delivery_sessions WHERE board_id=? AND session_ref=?",
				)
				.get(board, ref)
		);
	}

	/** Resolve the unique board owning an external (non-Pi) session ref. */
	resolveExternalSessionBoard(sessionRef: string): string | undefined {
		if (!this.available || !SESSION_REF.test(sessionRef)) return undefined;
		const rows = this.db
			.prepare(
				"SELECT board_id FROM board_delivery_sessions WHERE session_ref=? AND host<>'pi' LIMIT 2",
			)
			.all(sessionRef) as { board_id: string }[];
		if (rows.length > 1)
			throw new Error(
				`External session ${sessionRef} is registered on multiple boards`,
			);
		return rows[0]?.board_id;
	}

	pendingCount(board: string, ref: string, directOnly = false): number {
		if (!this.available) return 0;
		if (directOnly && !this.hasInboxDirect) return 0;
		const row = this.db
			.prepare(
				`SELECT COUNT(*) AS n FROM board_session_inbox WHERE board_id=? AND session_ref=?${directOnly ? " AND direct=1" : ""}`,
			)
			.get(board, ref) as { n: number } | undefined;
		return row?.n ?? 0;
	}

	listTargets(board: string, params: BoardParams, includePi: boolean) {
		const cursor = decodeCursor(params.cursor);
		assertCursorKeys(cursor, ["offset"]);
		const offset = readCursorInt(cursor, "offset", 0) ?? 0;
		const standalone = this.available;
		if (!standalone && !includePi) return { results: [], n_returned: 0 };
		const types = [
			...(standalone
				? [
						"SELECT board_id,session_ref AS target_ref,session_ref,host,created_at FROM board_delivery_sessions",
					]
				: []),
			...(includePi
				? [
						"SELECT board_id,target_ref,NULL AS session_ref,'pi' AS host,created_at FROM board_pi_members",
					]
				: []),
		];
		const rows = this.db
			.prepare(
				`SELECT target_ref,session_ref,host,created_at FROM (${types.join(" UNION ALL ")}) WHERE board_id=?
			ORDER BY created_at DESC,target_ref LIMIT ? OFFSET ?`,
			)
			.all(board, BROWSE_PAGE_LIMIT + 1, offset)
			.map(({ session_ref, ...target }) =>
				session_ref === null ? target : { ...target, session_ref },
			);
		return packPage(
			rows.slice(0, BROWSE_PAGE_LIMIT),
			BROWSE_PAGE_LIMIT,
			rows.length > BROWSE_PAGE_LIMIT,
			MAX_BROWSE_BYTES,
			(returned) => ({ offset: offset + returned }),
		);
	}

	enroll(board: string, ref: string, host: string, proof?: string) {
		this.ensureSchema();
		if (proof !== undefined) {
			this.db
				.prepare(
					`INSERT INTO board_delivery_sessions (board_id,session_ref,host,created_at,proof_hash)
				VALUES(?,?,?,?,?) ON CONFLICT(board_id,session_ref) DO UPDATE SET proof_hash=excluded.proof_hash`,
				)
				.run(board, ref, host, minuteTimestamp(), hashProof(proof));
			return;
		}
		this.db
			.prepare(
				`INSERT INTO board_delivery_sessions (board_id,session_ref,host,created_at)
			VALUES(?,?,?,?) ON CONFLICT DO NOTHING`,
			)
			.run(board, ref, host, minuteTimestamp());
	}

	verifyProof(board: string, ref: string, proof: string) {
		if (!this.available || !this.hasProofHash)
			throw new SessionProofVerificationError(
				board,
				ref,
				"session proof not recorded",
			);
		const row = this.db
			.prepare(
				"SELECT proof_hash FROM board_delivery_sessions WHERE board_id=? AND session_ref=?",
			)
			.get(board, ref) as { proof_hash: string | null } | undefined;
		if (
			!row ||
			typeof row.proof_hash !== "string" ||
			!proofMatches(row.proof_hash, proof)
		)
			throw new SessionProofVerificationError(
				board,
				ref,
				"invalid or missing proof",
			);
	}

	claim(board: string, ref: string, host: string, proof?: string): SessionPage {
		this.enroll(board, ref, host, proof);
		const page = this.read(board, ref);
		if (!page) throw new Error("Board session could not be registered");
		if (page.results.length || page.announcement_pending) {
			this.acknowledge(
				board,
				ref,
				page.results.map(({ message_id }) => message_id),
				page.announcement_pending,
			);
		}
		return page;
	}

	/** Caller resolved recipient existence in the same post transaction. */
	notify(board: string, message: string, recipients: ReadonlySet<string>) {
		if (!recipients.size) return;
		this.ensureInboxDirectColumn();
		const insert = this.db.prepare(
			`INSERT INTO board_session_inbox (board_id,session_ref,post_seq,direct)
			SELECT board_id,?,seq,1 FROM posts WHERE board_id=? AND id=?
			ON CONFLICT(board_id,session_ref,post_seq) DO UPDATE SET direct=1`,
		);
		for (const ref of recipients) insert.run(ref, board, message);
	}

	read(
		board: string,
		ref: string,
		options?: { directOnly?: boolean },
	): SessionPage | undefined {
		if (!this.available) return;
		const session = this.db
			.prepare(
				"SELECT announced FROM board_delivery_sessions WHERE board_id=? AND session_ref=?",
			)
			.get(board, ref);
		if (!session) return;
		const directOnly = options?.directOnly === true;
		const hasDirect = this.hasInboxDirect;
		if (directOnly && !hasDirect) {
			return {
				session_ref: ref,
				announcement_pending: session["announced"] === 0,
				results: [],
				has_more: false,
			};
		}
		const rows = this.db
			.prepare(
				`SELECT p.seq AS post_seq,p.id AS message_id,p.root AS thread_id,p.author,${hasDirect ? "i.direct" : "0 AS direct"} FROM board_session_inbox i
			JOIN posts p ON p.seq=i.post_seq AND p.board_id=i.board_id
			WHERE i.board_id=? AND i.session_ref=?${directOnly ? " AND i.direct=1" : ""} ORDER BY i.post_seq LIMIT ?`,
			)
			.all(board, ref, DELIVERY_BATCH_SIZE + 1) as {
			post_seq: number;
			message_id: string;
			thread_id: string;
			author: string;
			direct: number;
		}[];
		return {
			session_ref: ref,
			announcement_pending: session["announced"] === 0,
			results: rows.slice(0, DELIVERY_BATCH_SIZE).map((row) => ({
				message_id: row.message_id,
				thread_id: row.thread_id,
				post_seq: row.post_seq,
				author: row.author,
				direct: row.direct === 1,
			})),
			has_more: rows.length > DELIVERY_BATCH_SIZE,
		};
	}

	acknowledge(
		board: string,
		ref: string,
		ids: readonly string[],
		announce: boolean,
	) {
		if (!this.hasSession(board, ref))
			throw new Error("Board session not registered");
		if (ids.length)
			this.db
				.prepare(
					`DELETE FROM board_session_inbox WHERE board_id=? AND session_ref=? AND post_seq IN (
				SELECT seq FROM posts WHERE board_id=? AND id IN (SELECT value FROM json_each(?))
			)`,
				)
				.run(board, ref, board, JSON.stringify(ids));
		if (announce)
			this.db
				.prepare(
					"UPDATE board_delivery_sessions SET announced=1 WHERE board_id=? AND session_ref=?",
				)
				.run(board, ref);
		return { acknowledged: true as const };
	}

	deregister(board: string, ref: string) {
		if (!this.available) return { deregistered: false };
		this.db
			.prepare(
				"DELETE FROM board_session_inbox WHERE board_id=? AND session_ref=?",
			)
			.run(board, ref);
		this.db
			.prepare("DELETE FROM subscriptions WHERE board_id=? AND agent=?")
			.run(board, ref);
		const removed = this.db
			.prepare(
				"DELETE FROM board_delivery_sessions WHERE board_id=? AND session_ref=?",
			)
			.run(board, ref);
		return { deregistered: removed.changes > 0 };
	}
}
