import { createHash } from "node:crypto";
import { type FSWatcher, watch } from "node:fs";
import { lstat, open, opendir, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type Database from "better-sqlite3";
import { createIngestor } from "./ingest.ts";
import { object } from "./normalise.ts";
import { createProvenance } from "./provenance.ts";
import { createSourceOwnership } from "./source-ownership.ts";
import { createSourcePruning } from "./source-pruning.ts";
import { withSource } from "./source-records.ts";

const CHUNK_BYTES = 256 * 1024;
const BATCH_BYTES = 4 * 1024 * 1024;
const MAX_LINE_BYTES = 32 * 1024 * 1024;
const STAT_CONCURRENCY = 16;
const PRIORITY_REFRESH_MS = 10_000;
const DIR_CACHE_SAFETY_MS = 1_000;

interface FileState {
	id: number;
	path: string;
	identity: string;
	offset: number;
	line: number;
	tail: Buffer;
	skipping: number;
	mtime: number;
	session_id: string;
	project: string;
	blocked: number;
	malformed: number;
}

interface Candidate {
	path: string;
	identity: string;
	size: number;
	mtime: number;
}

interface CachedDirectory {
	mtime: number;
	subdirs: string[];
	files: string[];
}

function isEnoent(error: unknown): boolean {
	return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function mapBounded<T>(
	items: readonly T[],
	limit: number,
	run: (item: T) => Promise<void>,
): Promise<void> {
	if (!items.length) return;
	let cursor = 0;
	const workers = Math.min(limit, items.length);
	await Promise.all(
		Array.from({ length: workers }, async () => {
			while (cursor < items.length) {
				const item = items[cursor++];
				if (item !== undefined) await run(item);
			}
		}),
	);
}

async function statCandidate(full: string): Promise<Candidate | undefined> {
	try {
		const info = await lstat(full);
		if (!info.isFile()) return undefined;
		return {
			path: full,
			identity: `${info.dev}:${info.ino}`,
			size: info.size,
			mtime: info.mtimeMs,
		};
	} catch (error) {
		if (isEnoent(error)) return undefined;
		throw error;
	}
}

async function discover(
	root: string,
	optional = false,
	dirCache?: Map<string, CachedDirectory>,
	seenDirs?: Set<string>,
): Promise<Candidate[]> {
	const files: Candidate[] = [];
	async function walk(path: string): Promise<void> {
		let dirMtime: number | undefined;
		if (dirCache) {
			try {
				const info = await stat(path);
				dirMtime = info.mtimeMs;
			} catch (error) {
				if (isEnoent(error)) {
					dirCache.delete(path);
					if ((optional && path === root) || path !== root) return;
				}
				throw error;
			}
		}
		seenDirs?.add(path);
		let subdirs: string[];
		let jsonlFiles: string[];
		const cached = dirMtime !== undefined ? dirCache?.get(path) : undefined;
		if (
			cached &&
			dirMtime !== undefined &&
			cached.mtime === dirMtime &&
			Date.now() - dirMtime > DIR_CACHE_SAFETY_MS
		) {
			subdirs = cached.subdirs;
			jsonlFiles = cached.files;
		} else {
			let directory: Awaited<ReturnType<typeof opendir>>;
			try {
				directory = await opendir(path);
			} catch (error) {
				if (isEnoent(error)) {
					dirCache?.delete(path);
					if ((optional && path === root) || path !== root) return;
				}
				throw error;
			}
			subdirs = [];
			jsonlFiles = [];
			for await (const entry of directory) {
				const full = join(path, entry.name);
				if (entry.isDirectory()) subdirs.push(full);
				else if (entry.isFile() && entry.name.endsWith(".jsonl"))
					jsonlFiles.push(full);
			}
			if (dirCache && dirMtime !== undefined)
				dirCache.set(path, { mtime: dirMtime, subdirs, files: jsonlFiles });
		}
		await mapBounded(jsonlFiles, STAT_CONCURRENCY, async (full) => {
			const candidate = await statCandidate(full);
			if (candidate) files.push(candidate);
		});
		for (const subdir of subdirs) await walk(subdir);
	}
	await walk(root);
	return files.sort(
		(a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path),
	);
}

export function createIndexer(
	db: Database.Database,
	root: string,
	observationsRoot?: string,
) {
	const ownership = createSourceOwnership(db);
	const ingest = createIngestor(db);
	const putRecord = db.prepare("INSERT INTO source_records VALUES (?,?,?,?,?)");
	const provenance = createProvenance(db);
	const pruning = createSourcePruning(db);
	// Older releases blocked sparse rewrites before they could reconcile them.
	// Retry that specific diagnostic once; genuinely unsupported rewrites reblock.
	db.transaction(() => {
		const migrated = db
			.prepare(
				"INSERT OR IGNORE INTO metadata VALUES ('sparsePruningRetry','1')",
			)
			.run();
		if (migrated.changes)
			db.prepare(
				`UPDATE files SET blocked=0,issue=NULL WHERE blocked=1 AND issue=?`,
			).run(
				"File replaced, shortened or rewritten behind its cursor. Indexed history retained; use a fresh --db path to rebuild.",
			);
	})();
	const missingHeaders = db.prepare<[number], FileState>(`
		SELECT f.* FROM files f LEFT JOIN session_headers h ON h.file_id=f.id
		WHERE h.file_id IS NULL AND f.offset>0 AND f.blocked=0 AND f.id>?
		ORDER BY f.id LIMIT 64
	`);
	const getFile = db.prepare<[string], FileState>(
		"SELECT * FROM files WHERE path=?",
	);
	const cursors = db.prepare<
		[],
		Pick<FileState, "path" | "identity" | "offset" | "mtime" | "blocked">
	>("SELECT path,identity,offset,mtime,blocked FROM files");
	const putFile = db.prepare(
		"INSERT OR IGNORE INTO files(path,identity) VALUES (?,?)",
	);
	const checkpoint =
		db.prepare(`UPDATE files SET offset=@offset,line=@line,tail=@tail,skipping=@skipping,
		mtime=@mtime,malformed=@malformed WHERE id=@id`);
	const issue = db.prepare("UPDATE files SET issue=?,blocked=? WHERE id=?");
	const clearIssue = db.prepare(
		"UPDATE files SET issue=NULL,blocked=0 WHERE id=? AND (issue IS NOT NULL OR blocked<>0)",
	);
	const putMeta = db.prepare(
		"INSERT INTO metadata VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE value IS NOT excluded.value",
	);
	const revision = db.prepare(
		"UPDATE metadata SET value=CAST(value AS INTEGER)+1 WHERE key='revision'",
	);
	let bytesRead = 0;
	let stopped = false;
	let lastScan: string | null = null;
	let progressAt = 0;
	const dirCache = new Map<string, CachedDirectory>();
	const watchers = new Map<string, FSWatcher>();
	const dirtyFiles = new Set<string>();
	const dirtyDirs = new Set<string>();
	let observationsParentWatcher: FSWatcher | undefined;
	let watching = false;
	let watchersHealthy = false;
	let onWatchChange: (() => void) | undefined;

	function watchDirectory(dir: string): void {
		if (!watching || watchers.has(dir)) return;
		try {
			const watcher = watch(
				dir,
				{ persistent: false },
				(_eventType, filename) => {
					dirCache.delete(dir);
					if (typeof filename === "string" && filename.endsWith(".jsonl"))
						dirtyFiles.add(join(dir, filename));
					else dirtyDirs.add(dir);
					onWatchChange?.();
				},
			);
			watcher.on("error", () => {
				watcher.close();
				watchers.delete(dir);
				dirCache.delete(dir);
				watchersHealthy = false;
				dirtyDirs.add(root);
				if (observationsRoot) dirtyDirs.add(observationsRoot);
				onWatchChange?.();
			});
			watchers.set(dir, watcher);
		} catch {
			watchersHealthy = false;
		}
	}

	function watchObservationsParent(): void {
		if (!watching || !observationsRoot || observationsParentWatcher) return;
		if (watchers.has(observationsRoot)) return;
		const parentDir = dirname(observationsRoot);
		const targetName = basename(observationsRoot);
		try {
			const watcher = watch(
				parentDir,
				{ persistent: false },
				(_eventType, filename) => {
					if (!filename || filename === targetName) {
						dirtyDirs.add(observationsRoot);
						onWatchChange?.();
					}
				},
			);
			watcher.on("error", () => {
				watcher.close();
				observationsParentWatcher = undefined;
				watchersHealthy = false;
				dirtyDirs.add(observationsRoot);
				onWatchChange?.();
			});
			observationsParentWatcher = watcher;
		} catch {
			watchersHealthy = false;
		}
	}

	function startWatch(listener: () => void): void {
		watching = true;
		onWatchChange = listener;
		watchersHealthy = true;
	}

	function stopWatch(): void {
		watching = false;
		watchersHealthy = false;
		onWatchChange = undefined;
		for (const watcher of watchers.values()) watcher.close();
		watchers.clear();
		observationsParentWatcher?.close();
		observationsParentWatcher = undefined;
		dirtyFiles.clear();
		dirtyDirs.clear();
	}

	async function recoverHeaders(keepGoing: () => boolean): Promise<void> {
		let cursor = 0;
		while (!stopped && keepGoing()) {
			const batch = missingHeaders.all(cursor);
			if (!batch.length) return;
			for (const file of batch) {
				if (stopped || !keepGoing()) return;
				cursor = file.id;
				let handle;
				try {
					handle = await open(file.path, "r");
					const info = await handle.stat();
					if (
						`${info.dev}:${info.ino}` !== file.identity ||
						info.size < file.offset ||
						(info.size === file.offset && info.mtimeMs !== file.mtime)
					)
						continue;
					// Native session headers are small. Never replay bodies or alter source cursors.
					const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, file.offset));
					const first = await handle.read(
						buffer,
						0,
						Math.min(1024, buffer.length),
						0,
					);
					let length = first.bytesRead;
					let end = buffer.subarray(0, length).indexOf(10);
					if (end < 0 && length < buffer.length) {
						const rest = await handle.read(
							buffer,
							length,
							buffer.length - length,
							length,
						);
						length += rest.bytesRead;
						end = buffer.subarray(0, length).indexOf(10);
					}
					bytesRead += length;
					let record = {};
					if (end >= 0) {
						try {
							record = object(
								JSON.parse(buffer.subarray(0, end).toString("utf8")),
							);
						} catch (error) {
							if (!(error instanceof SyntaxError)) throw error;
						}
					}
					db.transaction(() => {
						provenance.recordHeader(file.id, record);
						ownership.queueDescendants(file.id);
						pruning.rememberHeader(file.id, record);
						revision.run();
					})();
				} catch (error) {
					if (
						!(
							error instanceof Error &&
							"code" in error &&
							error.code === "ENOENT"
						)
					)
						throw error;
				} finally {
					await handle?.close();
				}
			}
		}
	}

	function filterCandidates(files: Candidate[]): Candidate[] {
		const known = new Map(cursors.all().map((file) => [file.path, file]));
		return files.filter((candidate) => {
			const file = known.get(candidate.path);
			return (
				!file ||
				(!file.blocked &&
					(file.identity !== candidate.identity ||
						file.offset !== candidate.size ||
						(file.offset > 0 && file.mtime !== candidate.mtime)))
			);
		});
	}

	async function changedFiles(incremental = false): Promise<Candidate[]> {
		if (incremental && watching && watchersHealthy) {
			const pendingFiles = [...dirtyFiles];
			const pendingDirs = [...dirtyDirs];
			dirtyFiles.clear();
			dirtyDirs.clear();
			if (!pendingFiles.length && !pendingDirs.length) return [];
			const byPath = new Map<string, Candidate>();
			await mapBounded(pendingFiles, STAT_CONCURRENCY, async (full) => {
				const candidate = await statCandidate(full);
				if (candidate) byPath.set(candidate.path, candidate);
			});
			const seenDirs = new Set<string>();
			for (const dir of pendingDirs) {
				const found = await discover(
					dir,
					dir === observationsRoot || dir !== root,
					dirCache,
					seenDirs,
				);
				for (const candidate of found) byPath.set(candidate.path, candidate);
			}
			for (const dir of seenDirs) watchDirectory(dir);
			if (observationsRoot && watchers.has(observationsRoot)) {
				observationsParentWatcher?.close();
				observationsParentWatcher = undefined;
			}
			const sorted = [...byPath.values()].sort(
				(a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path),
			);
			return filterCandidates(sorted);
		}
		dirtyFiles.clear();
		dirtyDirs.clear();
		const seenDirs = new Set<string>();
		const files = (
			await Promise.all([
				discover(root, false, dirCache, seenDirs),
				observationsRoot
					? discover(observationsRoot, true, dirCache, seenDirs)
					: [],
			])
		)
			.flat()
			.sort((a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path));
		for (const cachedDir of dirCache.keys()) {
			if (!seenDirs.has(cachedDir)) dirCache.delete(cachedDir);
		}
		if (watching) {
			watchersHealthy = true;
			for (const [dir, watcher] of watchers) {
				if (!seenDirs.has(dir)) {
					watcher.close();
					watchers.delete(dir);
				}
			}
			for (const dir of seenDirs) watchDirectory(dir);
			if (observationsRoot) {
				if (watchers.has(observationsRoot)) {
					observationsParentWatcher?.close();
					observationsParentWatcher = undefined;
				} else {
					watchObservationsParent();
				}
			}
		}
		return filterCandidates(files);
	}

	function progress(phase: string, error: string | null = null): void {
		if (phase === "indexing" && Date.now() - progressAt < 2000) return;
		progressAt = Date.now();
		putMeta.run(
			"indexStatus",
			JSON.stringify({ phase, bytesRead, lastScan, error }),
		);
	}

	const consume = db.transaction(
		(file: FileState, chunk: Buffer, mtime: number) => {
			let base = file.offset - file.tail.length;
			let data = file.tail.length ? Buffer.concat([file.tail, chunk]) : chunk;
			file.offset += chunk.length;
			file.mtime = mtime;
			if (file.skipping) {
				const end = data.indexOf(10);
				if (end < 0) {
					checkpoint.run(file);
					return;
				}
				base += end + 1;
				data = data.subarray(end + 1);
				file.skipping = 0;
				file.line++;
			}
			let start = 0;
			for (
				let end = data.indexOf(10);
				end >= 0;
				end = data.indexOf(10, start)
			) {
				file.line++;
				const position = base + start;
				const raw = data.subarray(start, end);
				start = end + 1;
				if (!raw.length) continue;
				try {
					if (raw.length > MAX_LINE_BYTES)
						throw new Error("line exceeds 32 MiB");
					const value: unknown = JSON.parse(raw.toString("utf8"));
					const record = object(value);
					if (typeof record["type"] !== "string")
						throw new Error("record has no type");
					putRecord.run(
						file.id,
						file.line,
						position,
						raw.length,
						createHash("sha256").update(raw).digest("hex"),
					);
					withSource(db, file.id, file.line, record, () =>
						ingest(file, file.line, record),
					);
					if (file.line === 1) {
						ownership.queueDescendants(file.id);
						pruning.rememberHeader(file.id, record);
					}
				} catch (error) {
					// Invalid input is counted. SQLite/programming errors must stop the transaction, not lose an entry.
					if (
						!(error instanceof SyntaxError) &&
						!(
							error instanceof Error &&
							["line exceeds 32 MiB", "record has no type"].includes(
								error.message,
							)
						)
					)
						throw error;
					file.malformed++;
					issue.run(`Skipped line ${file.line}: ${error.message}`, 0, file.id);
				}
			}
			file.tail = Buffer.from(data.subarray(start));
			if (file.tail.length > MAX_LINE_BYTES) {
				file.tail = Buffer.alloc(0);
				file.skipping = 1;
				file.malformed++;
				issue.run(
					`Skipped line ${file.line + 1}: line exceeds 32 MiB`,
					0,
					file.id,
				);
			}
			checkpoint.run(file);
			revision.run();
		},
	);

	async function index(
		candidate: Candidate,
		keepGoing: () => boolean,
	): Promise<boolean> {
		putFile.run(candidate.path, candidate.identity);
		let file = getFile.get(candidate.path);
		if (!file || file.blocked) return false;
		if (
			file.identity !== candidate.identity ||
			candidate.size < file.offset ||
			(file.offset > 0 &&
				candidate.size === file.offset &&
				file.mtime !== candidate.mtime)
		) {
			const result = await pruning.reconcile(
				file,
				candidate,
				() => !stopped && keepGoing(),
				(count) => {
					bytesRead += count;
				},
			);
			if (result === "retry") return false;
			if (result === "unsupported") {
				issue.run(
					"File replaced, shortened or rewritten behind its cursor. Indexed history retained; use a fresh --db path to rebuild.",
					1,
					file.id,
				);
				revision.run();
				return false;
			}
			file = getFile.get(candidate.path);
			if (!file) return false;
		}
		if (candidate.size === file.offset) return false;
		const handle = await open(file.path, "r");
		try {
			const info = await handle.stat();
			if (
				`${info.dev}:${info.ino}` !== file.identity ||
				info.size < candidate.size
			)
				throw new Error("File changed while opening; retry on the next scan");
			let buffered = 0;
			let chunks: Buffer[] = [];
			const startedAt = file.offset;
			while (
				!stopped &&
				keepGoing() &&
				file.offset + buffered < candidate.size &&
				(file.offset - startedAt < BATCH_BYTES || buffered > 0)
			) {
				const buffer = Buffer.allocUnsafe(
					Math.min(CHUNK_BYTES, candidate.size - file.offset - buffered),
				);
				const read = await handle.read(
					buffer,
					0,
					buffer.length,
					file.offset + buffered,
				);
				if (!read.bytesRead)
					throw new Error(
						"File shortened while indexing; choose a fresh --db path to rebuild",
					);
				const chunk = buffer.subarray(0, read.bytesRead);
				chunks.push(chunk);
				buffered += read.bytesRead;
				bytesRead += read.bytesRead;
				// Persist complete lines in batches; do not rewrite a growing multi-megabyte image line for every chunk.
				if (
					(buffered >= BATCH_BYTES && chunk.includes(10)) ||
					buffered + file.tail.length > MAX_LINE_BYTES ||
					file.offset + buffered === candidate.size
				) {
					consume(
						file,
						chunks.length === 1 ? chunk : Buffer.concat(chunks, buffered),
						candidate.mtime,
					);
					buffered = 0;
					chunks = [];
				}
				progress("indexing");
			}
			if (!file.malformed) clearIssue.run(file.id);
			return file.offset < candidate.size;
		} finally {
			await handle.close();
		}
	}

	async function scan(
		keepGoing: () => boolean = () => true,
		options?: { incremental?: boolean },
	): Promise<void> {
		try {
			await recoverHeaders(keepGoing);
			let candidates = await changedFiles(options?.incremental === true);
			await ownership.replay(() => !stopped && keepGoing());
			if (!candidates.length) return;
			progress("indexing");
			let refreshedAt = Date.now();
			let position = 0;
			while (!stopped && keepGoing() && position < candidates.length) {
				const candidate = candidates[position++];
				if (!candidate) continue;
				try {
					if (await index(candidate, keepGoing)) candidates.push(candidate);
				} catch (error) {
					const file = getFile.get(candidate.path);
					if (file)
						issue.run(
							error instanceof Error ? error.message : String(error),
							0,
							file.id,
						);
					else throw error;
				}
				// New files and active tails must not wait behind the entire historical backfill.
				if (Date.now() - refreshedAt >= PRIORITY_REFRESH_MS) {
					candidates = await changedFiles(false);
					position = 0;
					refreshedAt = Date.now();
				} else if (
					watching &&
					watchersHealthy &&
					(dirtyFiles.size > 0 || dirtyDirs.size > 0)
				) {
					const urgent = await changedFiles(true);
					if (urgent.length) {
						const seen = new Set(urgent.map((item) => item.path));
						candidates = [
							...urgent,
							...candidates
								.slice(position)
								.filter((item) => !seen.has(item.path)),
						];
						position = 0;
					}
				}
			}
			await ownership.replay(() => !stopped && keepGoing());
			lastScan = `${new Date().toISOString().slice(0, 16)}Z`;
			progress("idle");
		} catch (error) {
			progress("error", error instanceof Error ? error.message : String(error));
		}
	}
	return {
		scan,
		startWatch,
		stopWatch,
		isWatchHealthy: () => watching && watchersHealthy,
		hasDirty: () => dirtyFiles.size > 0 || dirtyDirs.size > 0,
		stop: () => {
			stopped = true;
			stopWatch();
		},
	};
}
