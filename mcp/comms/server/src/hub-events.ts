import { existsSync, type FSWatcher, watch } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, dirname } from "node:path";
import type { HubEventRecord } from "@howaboua/agent-comms-core";
import type { CommsStorePool } from "./store-pool.ts";

const HEARTBEAT_MS = 25_000;
const FALLBACK_POLL_MS = 300;
const CATCHUP_PAGE_SIZE = 200;
const MAX_CATCHUP_EVENTS = 1_000;

export interface HubSseFilter {
	controllerSessionId?: string;
	workerId?: string;
	boardId?: string;
	afterSeq?: number;
	afterBoardSeq?: number;
}

interface SseSubscriber {
	readonly res: ServerResponse;
	readonly controllerSessionId: string | undefined;
	readonly workerId: string | undefined;
	readonly boardId: string | undefined;
	lastEventSeq: number;
	lastBoardSeq: number;
	readonly heartbeat: ReturnType<typeof setInterval>;
}

interface QueuedFrame {
	event: string;
	data: unknown;
	id?: number;
}

function writeSseFrame(
	res: ServerResponse,
	event: string,
	data: unknown,
	id?: number,
): boolean {
	if (res.writableEnded || res.destroyed) return false;
	let frame = "";
	if (id !== undefined) frame += `id: ${id}\n`;
	frame += `event: ${event}\n`;
	frame += `data: ${JSON.stringify(data)}\n\n`;
	return res.write(frame);
}

function writeSseComment(res: ServerResponse, comment: string): void {
	if (res.writableEnded || res.destroyed) return;
	res.write(`: ${comment}\n\n`);
}

function matchesSubscriber(sub: SseSubscriber, event: HubEventRecord): boolean {
	if (
		sub.controllerSessionId !== undefined &&
		event.controller_session_id !== sub.controllerSessionId
	)
		return false;
	if (sub.workerId !== undefined && event.worker_id !== sub.workerId)
		return false;
	if (sub.boardId !== undefined && event.board_id !== sub.boardId) return false;
	return true;
}

/**
 * Streams authenticated Hub invalidations over SSE with reconnect catch-up.
 * Combines 0ms in-process notify() with fs.watch + PRAGMA data_version fallback
 * so direct SQLite writers are observed without idle timers when 0 clients connect.
 */
export class HubEventBroadcaster {
	private readonly archivePath: string;
	private readonly archiveDir: string;
	private readonly archiveName: string;
	private readonly pool: CommsStorePool;
	private readonly subscribers = new Set<SseSubscriber>();
	private watcher: FSWatcher | undefined;
	private pollTimer: ReturnType<typeof setInterval> | undefined;
	private lastObservedDataVersion = -1;
	private closed = false;

	constructor(archivePath: string, pool: CommsStorePool, signal: AbortSignal) {
		this.archivePath = archivePath;
		this.archiveDir = dirname(archivePath);
		this.archiveName = basename(archivePath);
		this.pool = pool;
		signal.addEventListener("abort", () => this.close(), { once: true });
	}

	/** Wake active subscribers immediately after an in-process HTTP write. */
	notify(): void {
		if (this.closed || this.subscribers.size === 0) return;
		this.flush(true);
	}

	subscribe(
		_req: IncomingMessage,
		res: ServerResponse,
		filter: HubSseFilter,
	): void {
		if (this.closed) {
			res.writeHead(503, { "Content-Type": "application/json; charset=utf-8" });
			res.end(JSON.stringify({ error: "Server shutting down" }));
			return;
		}

		// Flush existing subscribers before reading/updating shared data_version
		// so a new subscriber never hides an intervening direct-SQLite write.
		if (this.subscribers.size > 0) {
			this.flush(false);
		}

		let cursorEventSeq = filter.afterSeq ?? 0;
		let currentBoardSeq = 0;
		const initialFrames: QueuedFrame[] = [];
		let observedDataVersion: number | undefined;

		// Read SQLite catch-up before sending 200 headers so storage failures return an HTTP error.
		if (existsSync(this.archivePath)) {
			const store = this.pool.getBoardReader();
			// Capture data_version BEFORE reading so any direct-SQLite write during catch-up
			// advances data_version beyond observedDataVersion and is caught on the next flush.
			observedDataVersion = store.dataVersion();
			if (filter.afterSeq === undefined) {
				const cursors = store.snapshotHubCursors(filter.boardId);
				cursorEventSeq = cursors.event_seq;
				currentBoardSeq = cursors.board_seq;
			} else {
				const firstPage = store.readHubEventsSince({
					after_seq: filter.afterSeq,
					...(filter.controllerSessionId
						? { controller_session_id: filter.controllerSessionId }
						: {}),
					...(filter.workerId ? { worker_id: filter.workerId } : {}),
					...(filter.boardId ? { board_id: filter.boardId } : {}),
					limit: CATCHUP_PAGE_SIZE,
				});
				currentBoardSeq = firstPage.latest_board_seq;
				let latestSeenSeq = firstPage.latest_event_seq;
				if (firstPage.resync_required) {
					initialFrames.push({
						event: "resync",
						data: {
							latest_event_seq: firstPage.latest_event_seq,
							latest_board_seq: currentBoardSeq,
							reason: "cursor_expired",
						},
					});
					cursorEventSeq = firstPage.latest_event_seq;
				} else {
					let page = firstPage;
					let replayed = 0;
					let backlogExceeded = false;
					while (page.events.length > 0) {
						for (const ev of page.events) {
							if (replayed >= MAX_CATCHUP_EVENTS) {
								backlogExceeded = true;
								break;
							}
							initialFrames.push({ event: ev.kind, data: ev, id: ev.seq });
							cursorEventSeq = ev.seq;
							replayed += 1;
						}
						latestSeenSeq = Math.max(latestSeenSeq, page.latest_event_seq);
						if (backlogExceeded) break;
						if (page.events.length < CATCHUP_PAGE_SIZE) break;
						page = store.readHubEventsSince({
							after_seq: cursorEventSeq,
							...(filter.controllerSessionId
								? { controller_session_id: filter.controllerSessionId }
								: {}),
							...(filter.workerId ? { worker_id: filter.workerId } : {}),
							...(filter.boardId ? { board_id: filter.boardId } : {}),
							limit: CATCHUP_PAGE_SIZE,
						});
						currentBoardSeq = page.latest_board_seq;
					}
					if (backlogExceeded) {
						initialFrames.length = 0;
						initialFrames.push({
							event: "resync",
							data: {
								latest_event_seq: latestSeenSeq,
								latest_board_seq: currentBoardSeq,
								reason: "backlog_exceeded",
							},
						});
					}
					cursorEventSeq = Math.max(cursorEventSeq, latestSeenSeq);
				}
			}
			if (
				filter.afterBoardSeq !== undefined &&
				currentBoardSeq > filter.afterBoardSeq
			) {
				initialFrames.push({
					event: "board_invalidation",
					data: {
						...(filter.boardId ? { board_id: filter.boardId } : {}),
						board_seq: currentBoardSeq,
					},
				});
			}
		} else if (filter.afterSeq !== undefined && filter.afterSeq > 0) {
			initialFrames.push({
				event: "resync",
				data: {
					latest_event_seq: 0,
					latest_board_seq: 0,
					reason: "cursor_expired",
				},
			});
			cursorEventSeq = 0;
		}

		res.writeHead(200, {
			"Content-Type": "text/event-stream; charset=utf-8",
			"Cache-Control": "no-cache, no-store",
			Connection: "keep-alive",
			"X-Accel-Buffering": "no",
		});
		res.flushHeaders();

		for (const frame of initialFrames) {
			writeSseFrame(res, frame.event, frame.data, frame.id);
		}
		writeSseFrame(res, "ready", {
			event_seq: cursorEventSeq,
			board_seq: currentBoardSeq,
		});

		if (res.writableEnded || res.destroyed) return;

		const heartbeat = setInterval(() => {
			try {
				writeSseComment(res, "ping");
			} catch {
				detach();
			}
		}, HEARTBEAT_MS);
		heartbeat.unref();

		const sub: SseSubscriber = {
			res,
			controllerSessionId: filter.controllerSessionId,
			workerId: filter.workerId,
			boardId: filter.boardId,
			lastEventSeq: cursorEventSeq,
			lastBoardSeq: currentBoardSeq,
			heartbeat,
		};
		const detach = () => {
			clearInterval(sub.heartbeat);
			if (this.subscribers.delete(sub) && this.subscribers.size === 0) {
				this.stopWatching();
			}
		};
		const wasEmpty = this.subscribers.size === 0;
		this.subscribers.add(sub);
		if (wasEmpty && observedDataVersion !== undefined) {
			this.lastObservedDataVersion = observedDataVersion;
		}
		this.ensureWatching();

		res.once("close", detach);
		res.once("error", detach);
	}

	private ensureWatching(): void {
		if (this.closed) return;
		if (!this.watcher && existsSync(this.archiveDir)) {
			try {
				this.watcher = watch(
					this.archiveDir,
					{ persistent: false },
					(_event, filename) => {
						if (
							!filename ||
							filename === this.archiveName ||
							filename === `${this.archiveName}-wal` ||
							filename === `${this.archiveName}-shm`
						) {
							this.flush(false);
						}
					},
				);
				this.watcher.on("error", () => {
					// Fallback timer continues polling if fs.watch errors.
				});
			} catch {
				// Fallback timer covers platforms/dirs where fs.watch is unavailable.
			}
		}
		if (!this.pollTimer) {
			this.pollTimer = setInterval(() => {
				this.flush(false);
			}, FALLBACK_POLL_MS);
			this.pollTimer.unref();
		}
	}

	private stopWatching(): void {
		this.watcher?.close();
		this.watcher = undefined;
		if (this.pollTimer) {
			clearInterval(this.pollTimer);
			this.pollTimer = undefined;
		}
	}

	private dropSubscriber(sub: SseSubscriber): void {
		clearInterval(sub.heartbeat);
		this.subscribers.delete(sub);
	}

	private flush(force: boolean): void {
		if (this.closed || this.subscribers.size === 0) return;
		if (!existsSync(this.archivePath)) return;

		let store: ReturnType<CommsStorePool["getBoardReader"]>;
		let dataVersion: number;
		let latestEventSeq: number;
		let latestGlobalBoardSeq: number;
		let newEvents: HubEventRecord[] = [];
		let resyncRequired = false;
		const boardSeqCache = new Map<string, number>();
		try {
			store = this.pool.getBoardReader();
			dataVersion = store.dataVersion();
			if (!force && dataVersion === this.lastObservedDataVersion) return;

			const cursors = store.snapshotHubCursors();
			latestEventSeq = cursors.event_seq;
			latestGlobalBoardSeq = cursors.board_seq;

			const minSubEventSeq = Math.min(
				...[...this.subscribers].map((sub) => sub.lastEventSeq),
			);
			if (latestEventSeq < minSubEventSeq) {
				resyncRequired = true;
			} else if (latestEventSeq > minSubEventSeq) {
				let cursor = minSubEventSeq;
				while (cursor < latestEventSeq) {
					const page = store.readHubEventsSince({
						after_seq: cursor,
						limit: CATCHUP_PAGE_SIZE,
					});
					if (page.resync_required) {
						resyncRequired = true;
						break;
					}
					if (page.events.length === 0) break;
					newEvents = newEvents.concat(page.events);
					if (newEvents.length >= MAX_CATCHUP_EVENTS) {
						resyncRequired = true;
						break;
					}
					cursor = page.events[page.events.length - 1]!.seq;
					if (page.events.length < CATCHUP_PAGE_SIZE) break;
				}
			}

			for (const sub of this.subscribers) {
				if (sub.boardId && !boardSeqCache.has(sub.boardId)) {
					boardSeqCache.set(sub.boardId, store.latestBoardPostSeq(sub.boardId));
				}
			}
			// Advance observed version only after all SQLite reads succeed.
			this.lastObservedDataVersion = dataVersion;
		} catch {
			return;
		}

		for (const sub of [...this.subscribers]) {
			if (sub.res.writableEnded || sub.res.destroyed) {
				this.dropSubscriber(sub);
				continue;
			}
			try {
				if (resyncRequired) {
					const subBoardSeq = sub.boardId
						? (boardSeqCache.get(sub.boardId) ?? latestGlobalBoardSeq)
						: latestGlobalBoardSeq;
					writeSseFrame(sub.res, "resync", {
						latest_event_seq: latestEventSeq,
						latest_board_seq: subBoardSeq,
						reason: "cursor_expired",
					});
					sub.lastEventSeq = latestEventSeq;
					sub.lastBoardSeq = subBoardSeq;
					continue;
				}
				for (const ev of newEvents) {
					if (ev.seq <= sub.lastEventSeq) continue;
					if (matchesSubscriber(sub, ev)) {
						writeSseFrame(sub.res, ev.kind, ev, ev.seq);
					}
					sub.lastEventSeq = ev.seq;
				}
				if (latestEventSeq > sub.lastEventSeq) {
					sub.lastEventSeq = latestEventSeq;
				}
				const subBoardSeq = sub.boardId
					? (boardSeqCache.get(sub.boardId) ?? latestGlobalBoardSeq)
					: latestGlobalBoardSeq;
				if (subBoardSeq > sub.lastBoardSeq) {
					writeSseFrame(sub.res, "board_invalidation", {
						...(sub.boardId ? { board_id: sub.boardId } : {}),
						board_seq: subBoardSeq,
					});
					sub.lastBoardSeq = subBoardSeq;
				}
			} catch {
				this.dropSubscriber(sub);
			}
		}

		if (this.subscribers.size === 0) this.stopWatching();
	}

	close(): void {
		if (this.closed) return;
		this.closed = true;
		this.stopWatching();
		for (const sub of this.subscribers) {
			clearInterval(sub.heartbeat);
			try {
				sub.res.end();
			} catch {
				// Best-effort close on shutdown.
			}
		}
		this.subscribers.clear();
	}
}
