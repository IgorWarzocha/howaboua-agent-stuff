import type { DatabaseSync } from "node:sqlite";
import { type PostRecord, preview } from "./paging.ts";
import { minuteTimestamp } from "./shared/timestamps.ts";

export type PiTarget = { ref: string; aliases: string[] };
type ExternalPost = PostRecord & {
	seq: number;
	targets: string;
	direct_targets: string;
};
const POLL_LIMIT = 16;
const MEMBERS_SCHEMA = `
CREATE TABLE IF NOT EXISTS board_pi_members (
	board_id TEXT NOT NULL, target_ref TEXT NOT NULL, aliases TEXT NOT NULL,
	created_at TEXT NOT NULL, PRIMARY KEY(board_id,target_ref));`;
const DELIVERY_SCHEMA = `
CREATE TABLE IF NOT EXISTS board_pi_delivery (
	board_id TEXT NOT NULL, target_ref TEXT NOT NULL, post_seq INTEGER NOT NULL,
	direct INTEGER NOT NULL, external INTEGER NOT NULL DEFAULT 1,
	PRIMARY KEY(board_id,target_ref,post_seq));
CREATE INDEX IF NOT EXISTS board_pi_delivery_cursor ON board_pi_delivery(board_id,post_seq,target_ref);
CREATE TRIGGER IF NOT EXISTS board_pi_delivery_deleted AFTER DELETE ON posts BEGIN
	DELETE FROM board_pi_delivery WHERE board_id=OLD.board_id AND post_seq=OLD.seq;
END;`;

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
	const rows = db.prepare(`PRAGMA table_info(${table})`).all() as {
		name: string;
	}[];
	return rows.some((row) => row.name === column);
}

/** Cross-host delivery edges only. Pi membership remains authoritative outside SQLite. */
export class PiBoardDelivery {
	private readonly db: DatabaseSync;
	private tablePresent: boolean | undefined;
	private deliveryTablePresent: boolean | undefined;
	private externalColumnPresent: boolean | undefined;
	constructor(db: DatabaseSync) {
		this.db = db;
	}

	resetTableCache() {
		if (this.tablePresent === false) this.tablePresent = undefined;
		if (this.deliveryTablePresent === false)
			this.deliveryTablePresent = undefined;
		if (this.externalColumnPresent === false)
			this.externalColumnPresent = undefined;
	}

	get available() {
		if (this.tablePresent !== undefined) return this.tablePresent;
		this.tablePresent = !!this.db
			.prepare(
				"SELECT 1 FROM sqlite_master WHERE type='table' AND name='board_pi_members'",
			)
			.get();
		return this.tablePresent;
	}

	get hasDelivery() {
		if (this.deliveryTablePresent !== undefined)
			return this.deliveryTablePresent;
		this.deliveryTablePresent = !!this.db
			.prepare(
				"SELECT 1 FROM sqlite_master WHERE type='table' AND name='board_pi_delivery'",
			)
			.get();
		return this.deliveryTablePresent;
	}

	private get hasExternalColumn() {
		if (!this.hasDelivery) return false;
		if (this.externalColumnPresent !== undefined)
			return this.externalColumnPresent;
		this.externalColumnPresent = hasColumn(
			this.db,
			"board_pi_delivery",
			"external",
		);
		return this.externalColumnPresent;
	}

	private ensureDeliverySchema() {
		if (!this.hasDelivery) {
			this.db.exec(DELIVERY_SCHEMA);
			this.deliveryTablePresent = true;
			this.externalColumnPresent = true;
			return;
		}
		if (!this.hasExternalColumn) {
			this.db.exec(
				"ALTER TABLE board_pi_delivery ADD COLUMN external INTEGER NOT NULL DEFAULT 1",
			);
			this.externalColumnPresent = true;
		}
	}

	hasTarget(board: string, target: string) {
		return (
			this.available &&
			!!this.db
				.prepare(
					"SELECT 1 FROM board_pi_members WHERE board_id=? AND target_ref=?",
				)
				.get(board, target)
		);
	}

	latestPostSequence(board: string) {
		return Number(
			this.db
				.prepare("SELECT max(seq) AS seq FROM posts WHERE board_id=?")
				.get(board)?.["seq"] ?? 0,
		);
	}

	hasDirectory(board: string, targets: readonly PiTarget[]) {
		if (!this.available) return false;
		const enrolled = this.db
			.prepare(
				"SELECT target_ref,aliases FROM board_pi_members WHERE board_id=?",
			)
			.all(board);
		const byRef = new Map(
			enrolled.map((row) => [row["target_ref"], row["aliases"]]),
		);
		return (
			byRef.size === targets.length &&
			targets.every(
				({ ref, aliases }) => byRef.get(ref) === JSON.stringify(aliases),
			)
		);
	}

	reconcile(board: string, targets: readonly PiTarget[]) {
		if (!this.available) {
			this.db.exec(MEMBERS_SCHEMA);
			this.tablePresent = true;
		}
		this.ensureDeliverySchema();
		const upsert = this.db.prepare(
			`INSERT INTO board_pi_members (board_id,target_ref,aliases,created_at)
			VALUES(?,?,?,?) ON CONFLICT (board_id,target_ref) DO UPDATE SET aliases=excluded.aliases`,
		);
		const now = minuteTimestamp();
		for (const { ref, aliases } of targets)
			upsert.run(board, ref, JSON.stringify(aliases), now);
		const refs = JSON.stringify(targets.map(({ ref }) => ref));
		for (const table of ["board_pi_members", "board_pi_delivery"]) {
			this.db
				.prepare(
					`DELETE FROM ${table} WHERE board_id=? AND target_ref NOT IN (SELECT value FROM json_each(?))`,
				)
				.run(board, refs);
		}
		return this.latestPostSequence(board);
	}

	/** Record external post recipients in the same transaction as the post. */
	commit(
		board: string,
		message: string,
		subscription: string,
		direct: ReadonlySet<string>,
	) {
		if (!this.available) return;
		this.ensureDeliverySchema();
		this.db
			.prepare(
				`INSERT OR IGNORE INTO board_pi_delivery (board_id,target_ref,post_seq,direct,external)
			SELECT m.board_id,m.target_ref,p.seq,0,1 FROM board_pi_members m
			JOIN posts p ON p.board_id=m.board_id AND p.id=?
			JOIN subscriptions s ON s.board_id=m.board_id AND s.target=? AND s.enabled=1
			WHERE m.board_id=? AND (
				s.agent=m.target_ref OR (
					s.agent IN (SELECT value FROM json_each(m.aliases)) AND NOT EXISTS (
						SELECT 1 FROM subscriptions n
						WHERE n.board_id=s.board_id AND n.target=s.target AND n.agent=m.target_ref
					)
				)
			)`,
			)
			.run(message, subscription, board);
		if (!direct.size) return;
		this.db
			.prepare(
				`INSERT INTO board_pi_delivery (board_id,target_ref,post_seq,direct,external)
			SELECT p.board_id,r.value,p.seq,1,1 FROM posts p, json_each(?) r
			WHERE p.board_id=? AND p.id=?
			ON CONFLICT (board_id,target_ref,post_seq) DO UPDATE SET direct=1`,
			)
			.run(JSON.stringify([...direct]), board, message);
	}

	/** Record native Pi direct recipients transactionally without emitting external live polls. */
	commitNativeDirect(
		board: string,
		message: string,
		direct: ReadonlySet<string>,
	) {
		if (!direct.size) return;
		this.ensureDeliverySchema();
		this.db
			.prepare(
				`INSERT INTO board_pi_delivery (board_id,target_ref,post_seq,direct,external)
			SELECT p.board_id,r.value,p.seq,1,0 FROM posts p, json_each(?) r
			WHERE p.board_id=? AND p.id=?
			ON CONFLICT (board_id,target_ref,post_seq) DO UPDATE SET direct=1`,
			)
			.run(JSON.stringify([...direct]), board, message);
	}

	poll(board: string, afterSeq: number) {
		const externalFilter = this.hasExternalColumn ? " AND external=1" : "";
		const rows = this.hasDelivery
			? (this.db
					.prepare(
						`WITH page AS (
					SELECT post_seq,
						json_group_array(target_ref) AS targets,
						COALESCE(json_group_array(target_ref) FILTER (WHERE direct=1), '[]') AS direct_targets
					FROM board_pi_delivery
					WHERE board_id=? AND post_seq>?${externalFilter}
					GROUP BY post_seq ORDER BY post_seq LIMIT ?
				)
				SELECT p.seq,p.id AS message_id,p.channel AS channel_name,p.author,
				p.root AS thread_id,p.created_at,p.text,page.targets,page.direct_targets
				FROM page JOIN posts p ON p.seq=page.post_seq ORDER BY p.seq`,
					)
					.all(board, afterSeq, POLL_LIMIT) as unknown as ExternalPost[])
			: [];
		return {
			nextCursor: rows.at(-1)?.seq ?? afterSeq,
			notices: rows.map(({ seq: _seq, targets, direct_targets, ...post }) => ({
				notice: preview(post, 150),
				recipients: parseTargets(targets),
				directRecipients: parseTargets(direct_targets),
			})),
		};
	}
}

function parseTargets(json: string): string[] {
	const refs: unknown = JSON.parse(json);
	if (!Array.isArray(refs) || !refs.every((ref) => typeof ref === "string"))
		throw new Error("Invalid Pi Board delivery targets");
	return refs;
}
