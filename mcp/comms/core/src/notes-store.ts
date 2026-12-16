import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fastCaseFold } from "./case-fold.ts";
import {
	NOTES_ACTIONS,
	type NotesAction,
	type NotesParams,
} from "./notes-contract.ts";
import {
	assertCursorKeys,
	BROWSE_PAGE_LIMIT,
	countCodePoints,
	decodeCursor,
	encodeCursor,
	packPage,
	readCursorInt,
	sliceStringToFitBytes,
} from "./paging.ts";
import { MAX_BROWSE_BYTES, MAX_READ_BYTES } from "./response.ts";
import { minuteTimestamp } from "./timestamps.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS notes (
	seq INTEGER PRIMARY KEY AUTOINCREMENT,
	canonical_path TEXT NOT NULL UNIQUE,
	agent TEXT NOT NULL,
	rel_path TEXT NOT NULL,
	content TEXT NOT NULL,
	folded_content TEXT NOT NULL,
	folded_path TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	bytes INTEGER
);
CREATE INDEX IF NOT EXISTS notes_agent_seq ON notes(agent, seq DESC);
CREATE INDEX IF NOT EXISTS notes_seq ON notes(seq DESC);
`;

const AGENT_ROOT_PATTERN = /^\/[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_-]+)*$/;
const AGENT_SUBTREE_FILTER = "(agent = ? OR (agent >= ? AND agent < ?))";
const SNIPPET_RADIUS = 80;
const MAX_SNIPPETS = 3;

function agentSubtreeParams(agent: string): [string, string, string] {
	return [agent, `${agent}/`, `${agent}0`];
}

export interface NoteSummary {
	path: string;
	agent: string;
	updated_at: string;
	bytes: number;
}

export interface NoteSearchHit extends NoteSummary {
	match_count: number;
	snippets: string[];
}

export interface NoteReadResult {
	path: string;
	agent: string;
	updated_at: string;
	content: string;
	has_more: boolean;
	next_cursor?: string;
}

export interface NoteWriteResult {
	path: string;
	agent: string;
	updated_at: string;
	bytes: number;
	created?: boolean;
}

export interface NoteDeleteResult {
	path: string;
	deleted: boolean;
}

export interface NotesAgentSummary {
	agent: string;
	note_count: number;
	last_updated: string;
}

export interface FullNoteRecord {
	path: string;
	agent: string;
	rel_path: string;
	updated_at: string;
	bytes: number;
	content: string;
}

type StoredNoteRow = {
	seq: number;
	canonical_path: string;
	agent: string;
	rel_path: string;
	content: string;
	folded_content: string;
	folded_path: string;
	updated_at: string;
	bytes: number;
};

type NoteMetaRow = {
	seq: number;
	canonical_path: string;
	agent: string;
	updated_at: string;
	bytes: number;
};

export function validateAgentRoot(agent: string): string {
	if (
		!agent ||
		/\p{Cc}/u.test(agent) ||
		agent === "/notes" ||
		agent.includes("/notes/") ||
		!AGENT_ROOT_PATTERN.test(agent)
	)
		throw new Error(`Invalid agent namespace ${JSON.stringify(agent)}`);
	return agent;
}

export function normalizeRelativeNotePath(raw: string): string {
	const cleaned = raw.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
	if (!cleaned || /\p{Cc}/u.test(cleaned))
		throw new Error(`Invalid note path ${JSON.stringify(raw)}`);
	const segments = cleaned.split("/");
	if (
		segments.some(
			(seg) => !seg || seg === "." || seg === ".." || seg.trim() !== seg,
		)
	)
		throw new Error(`Invalid note path ${JSON.stringify(raw)}`);
	return segments.join("/");
}

export function parseCanonicalNotePath(
	raw: string,
): { agent: string; relPath: string; canonicalPath: string } | undefined {
	if (!raw.startsWith("/")) return undefined;
	const marker = "/notes/";
	const idx = raw.indexOf(marker);
	if (idx <= 0) return undefined;
	const agent = validateAgentRoot(raw.slice(0, idx));
	const relPath = normalizeRelativeNotePath(raw.slice(idx + marker.length));
	return { agent, relPath, canonicalPath: `${agent}/notes/${relPath}` };
}

export function resolveOwnedNotePath(
	callerRoot: string,
	rawPath: string,
): { agent: string; relPath: string; canonicalPath: string } {
	const owner = validateAgentRoot(callerRoot);
	if (rawPath.startsWith("/")) {
		const canonical = parseCanonicalNotePath(rawPath);
		if (!canonical || canonical.agent !== owner)
			throw new Error(
				"Notes can only be modified inside your own session namespace; pass a relative path",
			);
		return canonical;
	}
	const relPath = normalizeRelativeNotePath(rawPath);
	return {
		agent: owner,
		relPath,
		canonicalPath: `${owner}/notes/${relPath}`,
	};
}

function buildSearchSnippets(
	content: string,
	foldedContent: string,
	foldedQuery: string,
): {
	match_count: number;
	snippets: string[];
} {
	if (!foldedQuery) return { match_count: 0, snippets: [] };
	let count = 0;
	let pos = 0;
	const snippets: string[] = [];
	// Locate matches using character-by-character alignment via original lowercase/slice fallback when lengths match
	const useExactIndices = foldedContent.length === content.length;
	while (true) {
		const idx = foldedContent.indexOf(foldedQuery, pos);
		if (idx === -1) break;
		count++;
		if (snippets.length < MAX_SNIPPETS && useExactIndices) {
			const start = Math.max(0, idx - SNIPPET_RADIUS);
			const end = Math.min(
				content.length,
				idx + foldedQuery.length + SNIPPET_RADIUS,
			);
			const prefix = start > 0 ? "…" : "";
			const suffix = end < content.length ? "…" : "";
			snippets.push(
				`${prefix}${content.slice(start, end).replace(/\s+/g, " ").trim()}${suffix}`,
			);
		}
		pos = idx + Math.max(1, foldedQuery.length);
	}
	if (count > 0 && snippets.length === 0) {
		const collapsed = content.replace(/\s+/g, " ").trim();
		snippets.push(
			collapsed.length > SNIPPET_RADIUS * 2
				? `${collapsed.slice(0, SNIPPET_RADIUS * 2)}…`
				: collapsed,
		);
	}
	return { match_count: count, snippets };
}

export class NotesStore {
	private db: DatabaseSync | undefined;
	private readonly archivePath: string;
	private readonly create: boolean;
	private readonly instanceId: string;
	private hasNotesTable: boolean;
	private hasBytesColumn: boolean;
	private schemaVersion: number;

	constructor(archivePath: string, create = true) {
		this.archivePath = resolve(archivePath);
		this.create = create;
		this.instanceId = randomBytes(6).toString("hex");
		this.hasNotesTable = false;
		this.hasBytesColumn = false;
		this.schemaVersion = 0;
		if (!create && !existsSync(this.archivePath)) {
			this.db = undefined;
			return;
		}
		this.open();
	}

	private open(): void {
		const resolved = this.archivePath;
		const fresh = this.create && !existsSync(resolved);
		if (this.create)
			mkdirSync(dirname(resolved), { recursive: true, mode: 0o700 });
		this.db = new DatabaseSync(resolved, { readOnly: !this.create });
		this.db.exec("PRAGMA busy_timeout=5000;");
		if (this.create) {
			const hasTable = Boolean(
				this.db
					.prepare(
						"SELECT 1 FROM sqlite_master WHERE type='table' AND name='notes'",
					)
					.get(),
			);
			const columns = hasTable
				? (this.db.prepare("PRAGMA table_info(notes)").all() as {
						name: string;
					}[])
				: [];
			const hasBytes = columns.some((column) => column.name === "bytes");
			const schemaObjectCount = hasTable
				? this.db
						.prepare(
							`SELECT name FROM sqlite_master
							WHERE (type='index' AND name IN ('notes_agent_seq','notes_seq'))
								OR (type='trigger' AND name='notes_update_bytes')`,
						)
						.all().length
				: 0;
			const mode = (
				this.db.prepare("PRAGMA journal_mode").get() as
					| { journal_mode?: string }
					| undefined
			)?.journal_mode?.toLowerCase();
			if (
				fresh ||
				!hasTable ||
				!hasBytes ||
				schemaObjectCount < 3 ||
				mode !== "wal"
			) {
				try {
					chmodSync(resolved, 0o600);
				} catch {
					// Best-effort permission hardening on existing filesystems.
				}
				if (mode !== "wal") this.db.exec("PRAGMA journal_mode=WAL;");
				this.db.exec("BEGIN IMMEDIATE;");
				try {
					this.db.exec(SCHEMA);
					const colsAfter = this.db
						.prepare("PRAGMA table_info(notes)")
						.all() as { name: string }[];
					if (!colsAfter.some((column) => column.name === "bytes")) {
						this.db.exec("ALTER TABLE notes ADD COLUMN bytes INTEGER;");
						this.db.exec(
							"UPDATE notes SET bytes = length(CAST(content AS BLOB)) WHERE bytes IS NULL;",
						);
					}
					// Writers opened before migration still update content without setting bytes.
					this.db.exec(`
						CREATE TRIGGER IF NOT EXISTS notes_update_bytes
						AFTER UPDATE OF content ON notes
						WHEN NEW.bytes IS NOT octet_length(NEW.content)
						BEGIN
							UPDATE notes SET bytes = octet_length(NEW.content) WHERE seq = NEW.seq;
						END;
					`);
					this.db.exec("COMMIT;");
				} catch (error) {
					if (this.db.isTransaction) {
						try {
							this.db.exec("ROLLBACK;");
						} catch {
							// Ignore rollback failure.
						}
					}
					throw error;
				}
			}
			this.hasNotesTable = true;
			this.hasBytesColumn = true;
		} else {
			this.inspectReadOnlySchema();
		}
		this.schemaVersion = Number(
			(
				this.db.prepare("PRAGMA schema_version").get() as
					| { schema_version?: number }
					| undefined
			)?.schema_version ?? 0,
		);
	}

	private inspectReadOnlySchema(): void {
		if (!this.db) return;
		const row = this.db
			.prepare(
				"SELECT 1 FROM sqlite_master WHERE type='table' AND name='notes'",
			)
			.get();
		this.hasNotesTable = Boolean(row);
		if (this.hasNotesTable) {
			const cols = this.db.prepare("PRAGMA table_info(notes)").all() as {
				name: string;
			}[];
			this.hasBytesColumn = cols.some((column) => column.name === "bytes");
		} else {
			this.hasBytesColumn = false;
		}
	}

	private ensureReady(): boolean {
		if (!this.db) {
			if (this.create || !existsSync(this.archivePath)) return false;
			this.open();
		}
		if (!this.db) return false;
		if (!this.hasNotesTable || !this.hasBytesColumn) {
			const current = Number(
				(
					this.db.prepare("PRAGMA schema_version").get() as
						| { schema_version?: number }
						| undefined
				)?.schema_version ?? 0,
			);
			if (current !== this.schemaVersion) {
				this.schemaVersion = current;
				this.inspectReadOnlySchema();
			}
		}
		return this.hasNotesTable;
	}

	private bytesColumnExpr(): string {
		return this.hasBytesColumn
			? "COALESCE(bytes, length(CAST(content AS BLOB)))"
			: "length(CAST(content AS BLOB))";
	}

	/** Lightweight version token that changes whenever another connection commits to notes.sqlite. */
	versionToken(): string {
		if (!this.db) {
			if (!this.create && existsSync(this.archivePath)) this.open();
			if (!this.db) return `${this.instanceId}-empty`;
		}
		const dataVersion = Number(
			(
				this.db.prepare("PRAGMA data_version").get() as
					| { data_version?: number }
					| undefined
			)?.data_version ?? 0,
		);
		const schemaVersion = Number(
			(
				this.db.prepare("PRAGMA schema_version").get() as
					| { schema_version?: number }
					| undefined
			)?.schema_version ?? 0,
		);
		return `${this.instanceId}-${dataVersion}-${schemaVersion}`;
	}

	close(): void {
		this.db?.close();
		this.db = undefined;
	}

	private transaction<T>(fn: () => T): T {
		if (!this.db) throw new Error("Notes store is read-only");
		this.db.exec("BEGIN IMMEDIATE");
		try {
			const value = fn();
			this.db.exec("COMMIT");
			return value;
		} catch (error) {
			try {
				this.db.exec("ROLLBACK");
			} catch {
				// Ignore rollback failure when already closed.
			}
			throw error;
		}
	}

	listAgents(): NotesAgentSummary[] {
		if (!this.ensureReady() || !this.db) return [];
		return this.db
			.prepare(
				`SELECT agent, COUNT(*) AS note_count, MAX(updated_at) AS last_updated
				FROM notes GROUP BY agent ORDER BY MAX(seq) DESC`,
			)
			.all()
			.map((row) => ({
				agent: String(row["agent"]),
				note_count: Number(row["note_count"]),
				last_updated: String(row["last_updated"]),
			}));
	}

	recentNotes(agent: string, limit = 5): NoteSummary[] {
		if (!this.ensureReady() || !this.db) return [];
		const target = validateAgentRoot(agent);
		const rows = this.db
			.prepare(
				`SELECT canonical_path, agent, updated_at, ${this.bytesColumnExpr()} AS bytes
				FROM notes WHERE ${AGENT_SUBTREE_FILTER} ORDER BY seq DESC LIMIT ?`,
			)
			.all(...agentSubtreeParams(target), limit) as {
			canonical_path: string;
			agent: string;
			updated_at: string;
			bytes: number;
		}[];
		return rows.map((row) => ({
			path: row.canonical_path,
			agent: row.agent,
			updated_at: row.updated_at,
			bytes: Number(row.bytes),
		}));
	}

	getFullNote(canonicalPath: string): FullNoteRecord | undefined {
		if (!this.ensureReady() || !this.db) return undefined;
		const parsed = parseCanonicalNotePath(canonicalPath);
		if (!parsed) throw new Error("Invalid canonical note path");
		const row = this.db
			.prepare(
				`SELECT canonical_path, agent, rel_path, content, updated_at
				FROM notes WHERE canonical_path=?`,
			)
			.get(parsed.canonicalPath) as
			| {
					canonical_path: string;
					agent: string;
					rel_path: string;
					content: string;
					updated_at: string;
			  }
			| undefined;
		if (!row) return undefined;
		return {
			path: row.canonical_path,
			agent: row.agent,
			rel_path: row.rel_path,
			updated_at: row.updated_at,
			bytes: Buffer.byteLength(row.content, "utf8"),
			content: row.content,
		};
	}

	list(
		callerRoot: string,
		options: { agent?: string; cursor?: string } = {},
		canRead?: (agentRoot: string) => boolean,
	): { results: NoteSummary[]; has_more: boolean; next_cursor?: string } {
		if (!this.ensureReady() || !this.db)
			return { results: [], has_more: false };
		const filterAgent = resolveAgentFilter(callerRoot, options.agent);
		const beforeSeq = parseSeqCursor(options.cursor);
		const limit = canRead ? 200 : BROWSE_PAGE_LIMIT + 1;
		const rows = this.fetchMetaRows(filterAgent, beforeSeq, limit);
		const visible = canRead ? rows.filter((row) => canRead(row.agent)) : rows;
		const pageItems = visible.slice(0, BROWSE_PAGE_LIMIT + 1);
		const hasMoreRows = pageItems.length > BROWSE_PAGE_LIMIT;
		const mapped = pageItems.slice(0, BROWSE_PAGE_LIMIT).map((row) => ({
			seq: row.seq,
			item: {
				path: row.canonical_path,
				agent: row.agent,
				updated_at: row.updated_at,
				bytes: Number(row.bytes),
			},
		}));
		const packed = packPage(
			mapped.map((m) => m.item),
			BROWSE_PAGE_LIMIT,
			hasMoreRows,
			MAX_BROWSE_BYTES,
			(returnedCount) => {
				const last = mapped[returnedCount - 1];
				return last ? { s: last.seq } : {};
			},
		);
		return {
			results: packed.results,
			has_more: Boolean(packed.has_more),
			...(packed.next_cursor ? { next_cursor: packed.next_cursor } : {}),
		};
	}

	search(
		callerRoot: string,
		query: string,
		options: { agent?: string; cursor?: string } = {},
		canRead: (agentRoot: string) => boolean = () => true,
	): { results: NoteSearchHit[]; has_more: boolean; next_cursor?: string } {
		if (!this.ensureReady() || !this.db)
			return { results: [], has_more: false };
		const foldedQuery = fastCaseFold(query.trim());
		if (!foldedQuery) throw new Error("search query must be nonblank");
		const filterAgent = resolveAgentFilter(callerRoot, options.agent);
		const beforeSeq = parseSeqCursor(options.cursor);
		const rows = this.fetchSearchRows(filterAgent, beforeSeq, foldedQuery);
		const visible = rows.filter((row) => canRead(row.agent));
		const hits: { seq: number; item: NoteSearchHit }[] = [];
		for (const row of visible) {
			const contentHit = buildSearchSnippets(
				row.content,
				row.folded_content,
				foldedQuery,
			);
			const pathMatch = row.folded_path.includes(foldedQuery);
			if (contentHit.match_count === 0 && !pathMatch) continue;
			hits.push({
				seq: row.seq,
				item: {
					path: row.canonical_path,
					agent: row.agent,
					updated_at: row.updated_at,
					bytes: Number(row.bytes),
					match_count: contentHit.match_count + (pathMatch ? 1 : 0),
					snippets: contentHit.snippets,
				},
			});
			if (hits.length > BROWSE_PAGE_LIMIT) break;
		}
		const hasMoreRows = hits.length > BROWSE_PAGE_LIMIT;
		const limited = hits.slice(0, BROWSE_PAGE_LIMIT);
		const packed = packPage(
			limited.map((h) => h.item),
			BROWSE_PAGE_LIMIT,
			hasMoreRows,
			MAX_BROWSE_BYTES,
			(returnedCount) => {
				const last = limited[returnedCount - 1];
				return last ? { s: last.seq } : {};
			},
		);
		return {
			results: packed.results,
			has_more: Boolean(packed.has_more),
			...(packed.next_cursor ? { next_cursor: packed.next_cursor } : {}),
		};
	}

	read(
		callerRoot: string,
		rawPath: string,
		options: { agent?: string; cursor?: string } = {},
		canRead: (agentRoot: string) => boolean = () => true,
	): NoteReadResult {
		const target = resolveReadTarget(callerRoot, rawPath, options.agent);
		if (!canRead(target.agent))
			throw new Error(`Cannot read notes for ${target.agent}`);
		if (!this.ensureReady() || !this.db)
			throw new Error(`Note not found: ${target.canonicalPath}`);
		const row = this.db
			.prepare(
				"SELECT canonical_path, agent, content, updated_at FROM notes WHERE canonical_path=?",
			)
			.get(target.canonicalPath) as
			| {
					canonical_path: string;
					agent: string;
					content: string;
					updated_at: string;
			  }
			| undefined;
		if (!row) throw new Error(`Note not found: ${target.canonicalPath}`);

		const totalChars = countCodePoints(row.content);
		const start = parseOffsetCursor(options.cursor, totalChars);
		const baseShellBytes = Buffer.byteLength(
			JSON.stringify({
				path: row.canonical_path,
				agent: row.agent,
				updated_at: row.updated_at,
				content: "",
				has_more: true,
				next_cursor: encodeCursor({ o: totalChars }),
			}),
		);
		const contentBudget = Math.max(512, MAX_READ_BYTES - baseShellBytes - 64);
		const sliced = sliceStringToFitBytes(row.content, start, contentBudget);
		const hasMore = sliced.hasMore;
		return {
			path: row.canonical_path,
			agent: row.agent,
			updated_at: row.updated_at,
			content: sliced.text,
			has_more: hasMore,
			...(hasMore
				? { next_cursor: encodeCursor({ o: sliced.nextOffset }) }
				: {}),
		};
	}

	write(callerRoot: string, rawPath: string, content: string): NoteWriteResult {
		const target = resolveOwnedNotePath(callerRoot, rawPath);
		const now = minuteTimestamp();
		return this.transaction(() => {
			if (!this.db) throw new Error("Notes store is read-only");
			const existing = this.db
				.prepare("SELECT canonical_path FROM notes WHERE canonical_path=?")
				.get(target.canonicalPath);
			const nextSeq = Number(
				(
					this.db
						.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM notes")
						.get() as { next: number }
				).next,
			);
			const foldedContent = fastCaseFold(content);
			const foldedPath = fastCaseFold(target.canonicalPath);
			const bytes = Buffer.byteLength(content, "utf8");
			if (existing) {
				this.db
					.prepare(
						`UPDATE notes
						SET seq=?, content=?, folded_content=?, folded_path=?, updated_at=?, bytes=?
						WHERE canonical_path=?`,
					)
					.run(
						nextSeq,
						content,
						foldedContent,
						foldedPath,
						now,
						bytes,
						target.canonicalPath,
					);
			} else {
				this.db
					.prepare(
						`INSERT INTO notes (seq, canonical_path, agent, rel_path, content, folded_content, folded_path, updated_at, bytes)
						VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
					)
					.run(
						nextSeq,
						target.canonicalPath,
						target.agent,
						target.relPath,
						content,
						foldedContent,
						foldedPath,
						now,
						bytes,
					);
			}
			return {
				path: target.canonicalPath,
				agent: target.agent,
				updated_at: now,
				bytes,
				...(!existing ? { created: true } : {}),
			};
		});
	}

	append(
		callerRoot: string,
		rawPath: string,
		content: string,
	): NoteWriteResult {
		const target = resolveOwnedNotePath(callerRoot, rawPath);
		const now = minuteTimestamp();
		return this.transaction(() => {
			if (!this.db) throw new Error("Notes store is read-only");
			const existing = this.db
				.prepare("SELECT content FROM notes WHERE canonical_path=?")
				.get(target.canonicalPath) as { content: string } | undefined;
			const nextSeq = Number(
				(
					this.db
						.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM notes")
						.get() as { next: number }
				).next,
			);
			const nextContent = existing
				? existing.content &&
					!existing.content.endsWith("\n") &&
					content &&
					!content.startsWith("\n")
					? `${existing.content}\n${content}`
					: `${existing.content}${content}`
				: content;
			const foldedContent = fastCaseFold(nextContent);
			const foldedPath = fastCaseFold(target.canonicalPath);
			const bytes = Buffer.byteLength(nextContent, "utf8");
			if (existing) {
				this.db
					.prepare(
						`UPDATE notes
						SET seq=?, content=?, folded_content=?, folded_path=?, updated_at=?, bytes=?
						WHERE canonical_path=?`,
					)
					.run(
						nextSeq,
						nextContent,
						foldedContent,
						foldedPath,
						now,
						bytes,
						target.canonicalPath,
					);
			} else {
				this.db
					.prepare(
						`INSERT INTO notes (seq, canonical_path, agent, rel_path, content, folded_content, folded_path, updated_at, bytes)
						VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
					)
					.run(
						nextSeq,
						target.canonicalPath,
						target.agent,
						target.relPath,
						nextContent,
						foldedContent,
						foldedPath,
						now,
						bytes,
					);
			}
			return {
				path: target.canonicalPath,
				agent: target.agent,
				updated_at: now,
				bytes,
				...(!existing ? { created: true } : {}),
			};
		});
	}

	delete(callerRoot: string, rawPath: string): NoteDeleteResult {
		const target = resolveOwnedNotePath(callerRoot, rawPath);
		return this.transaction(() => {
			if (!this.db) throw new Error("Notes store is read-only");
			const result = this.db
				.prepare("DELETE FROM notes WHERE canonical_path=?")
				.run(target.canonicalPath);
			return {
				path: target.canonicalPath,
				deleted: Number(result.changes) > 0,
			};
		});
	}

	execute(
		callerRoot: string,
		params: NotesParams & { action: NotesAction },
		canRead?: (agentRoot: string) => boolean,
	): Record<string, unknown> {
		switch (params.action) {
			case "list":
				return this.list(
					callerRoot,
					{
						...(params.agent !== undefined ? { agent: params.agent } : {}),
						...(params.cursor !== undefined ? { cursor: params.cursor } : {}),
					},
					canRead,
				);
			case "search":
				return this.search(
					callerRoot,
					params.query ?? "",
					{
						...(params.agent !== undefined ? { agent: params.agent } : {}),
						...(params.cursor !== undefined ? { cursor: params.cursor } : {}),
					},
					canRead,
				);
			case "read":
				return {
					...this.read(
						callerRoot,
						params.path ?? "",
						{
							...(params.agent !== undefined ? { agent: params.agent } : {}),
							...(params.cursor !== undefined ? { cursor: params.cursor } : {}),
						},
						canRead,
					),
				};
			case "write":
				return {
					...this.write(callerRoot, params.path ?? "", params.content ?? ""),
				};
			case "append":
				return {
					...this.append(callerRoot, params.path ?? "", params.content ?? ""),
				};
			case "delete":
				return { ...this.delete(callerRoot, params.path ?? "") };
			default: {
				const _exhaustive: never = params.action;
				throw new Error(
					`Unsupported action ${String(_exhaustive)}. Actions: ${NOTES_ACTIONS.join(", ")}`,
				);
			}
		}
	}

	private fetchMetaRows(
		filterAgent: string | undefined,
		beforeSeq: number | undefined,
		limit: number,
	): NoteMetaRow[] {
		if (!this.db) return [];
		const conditions: string[] = [];
		const args: (string | number)[] = [];
		if (filterAgent !== undefined) {
			conditions.push(AGENT_SUBTREE_FILTER);
			args.push(...agentSubtreeParams(filterAgent));
		}
		if (beforeSeq !== undefined) {
			conditions.push("seq < ?");
			args.push(beforeSeq);
		}
		const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
		return this.db
			.prepare(
				`SELECT seq, canonical_path, agent, updated_at, ${this.bytesColumnExpr()} AS bytes
				FROM notes ${where} ORDER BY seq DESC LIMIT ?`,
			)
			.all(...args, limit) as NoteMetaRow[];
	}

	private fetchSearchRows(
		filterAgent: string | undefined,
		beforeSeq: number | undefined,
		foldedQuery: string,
	): StoredNoteRow[] {
		if (!this.db) return [];
		const conditions: string[] = [];
		const args: (string | number)[] = [];
		if (filterAgent !== undefined) {
			conditions.push(AGENT_SUBTREE_FILTER);
			args.push(...agentSubtreeParams(filterAgent));
		}
		if (beforeSeq !== undefined) {
			conditions.push("seq < ?");
			args.push(beforeSeq);
		}
		conditions.push(
			"(instr(folded_content, ?) > 0 OR instr(folded_path, ?) > 0)",
		);
		args.push(foldedQuery, foldedQuery);
		const where = `WHERE ${conditions.join(" AND ")}`;
		return this.db
			.prepare(
				`SELECT seq, canonical_path, agent, rel_path, content, folded_content, folded_path, updated_at, ${this.bytesColumnExpr()} AS bytes
				FROM notes ${where} ORDER BY seq DESC LIMIT 200`,
			)
			.all(...args) as StoredNoteRow[];
	}
}

function resolveAgentFilter(
	callerRoot: string,
	rawAgent: string | undefined,
): string | undefined {
	if (
		rawAgent === undefined ||
		rawAgent === "/" ||
		rawAgent === "all" ||
		rawAgent === "*"
	)
		return undefined;
	if (rawAgent === "me") return validateAgentRoot(callerRoot);
	return validateAgentRoot(
		rawAgent.startsWith("/")
			? rawAgent
			: `${validateAgentRoot(callerRoot)}/${rawAgent}`,
	);
}

function resolveReadTarget(
	callerRoot: string,
	rawPath: string,
	rawAgent: string | undefined,
): { agent: string; relPath: string; canonicalPath: string } {
	const canonical = parseCanonicalNotePath(rawPath);
	if (canonical) {
		if (rawAgent !== undefined) {
			const expectedAgent = resolveAgentFilter(callerRoot, rawAgent);
			if (expectedAgent && expectedAgent !== canonical.agent)
				throw new Error(
					`Canonical path ${canonical.canonicalPath} does not match agent ${rawAgent}`,
				);
		}
		return canonical;
	}
	if (rawPath.startsWith("/"))
		throw new Error(
			"Absolute note paths must look like /<session>/notes/<path>",
		);
	const owner =
		rawAgent !== undefined && rawAgent !== "me"
			? validateAgentRoot(
					rawAgent.startsWith("/")
						? rawAgent
						: `${validateAgentRoot(callerRoot)}/${rawAgent}`,
				)
			: validateAgentRoot(callerRoot);
	const relPath = normalizeRelativeNotePath(rawPath);
	return {
		agent: owner,
		relPath,
		canonicalPath: `${owner}/notes/${relPath}`,
	};
}

function parseSeqCursor(raw: string | undefined): number | undefined {
	if (raw === undefined) return undefined;
	const decoded = decodeCursor(raw);
	assertCursorKeys(decoded, ["s"]);
	return readCursorInt(decoded, "s", 1);
}

function parseOffsetCursor(raw: string | undefined, maxOffset: number): number {
	if (raw === undefined) return 0;
	const decoded = decodeCursor(raw);
	assertCursorKeys(decoded, ["o"]);
	const offset = readCursorInt(decoded, "o", 0);
	if (offset === undefined || offset > maxOffset)
		throw new Error("Invalid note read cursor");
	return offset;
}
