import { existsSync, mkdirSync, watch, type FSWatcher } from "node:fs";
import { basename, dirname } from "node:path";
import {
	BoardStore,
	type CreateHubWorkerTaskResult,
	type HubEventRecord,
	type HubWorkerBackend,
	type HubWorkerFilter,
	type HubWorkerHarness,
	type HubWorkerRecord,
	type HubWorkerTaskView,
	type RegisterHubWorkerResult,
} from "@howaboua/agent-comms-core";

export type HubTarget =
	| {
			mode: "http";
			url: string;
			hubId?: string;
			token?: string;
			boardId?: string;
	  }
	| { mode: "local"; archivePath: string };

export function hubTargetKey(target: HubTarget): string {
	return target.mode === "http"
		? "http:" + target.url + (target.hubId ? "#" + target.hubId : "")
		: "local:" + target.archivePath;
}

export class HubHttpError extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.name = "HubHttpError";
		this.status = status;
	}
}

interface HubStreamOptions {
	afterSeq?: number;
	afterBoardSeq?: number;
	controllerSessionId?: string;
	boardId?: string;
	signal?: AbortSignal;
	reconnectDelayMs?: number;
	maxReconnectDelayMs?: number;
	idleTimeoutMs?: number;
	onEvent?: (event: HubEventRecord) => void;
	onBoardInvalidation?: (info: {
		board_id?: string;
		board_seq: number;
	}) => void;
	onResync?: (info: {
		latest_event_seq: number;
		latest_board_seq: number;
		reason: string;
	}) => void;
	onReady?: (info: { event_seq: number; board_seq: number }) => void;
	onError?: (error: Error) => void;
}

export interface HubSubscription {
	readonly lastEventSeq: number;
	readonly lastBoardSeq: number;
	close(): void;
	readonly done: Promise<void>;
}

interface HubRegisterPayload {
	worker_id?: string;
	host_id: string;
	backend: HubWorkerBackend;
	terminal_id: string;
	pid: number;
	created_ms?: number;
	harness: HubWorkerHarness;
	harness_session_id?: string;
	controller_session_id: string;
	controller_host_id?: string;
	name: string;
	board_id?: string;
	board_thread_id?: string;
	watch?: boolean;
}

export interface HubBackendClient {
	readonly target: HubTarget;
	readonly key: string;
	registerWorker(
		payload: HubRegisterPayload,
		signal?: AbortSignal,
	): Promise<RegisterHubWorkerResult>;
	listWorkers(
		filter?: HubWorkerFilter,
		signal?: AbortSignal,
	): Promise<{
		workers: HubWorkerRecord[];
		event_seq: number;
		board_seq: number;
	}>;
	setWorkerWatch(
		payload: {
			worker_id: string;
			watch: boolean;
			controller_session_id?: string;
		},
		signal?: AbortSignal,
	): Promise<{ worker: HubWorkerRecord; event_seq: number }>;
	markWorkerExited(
		payload: {
			worker_id: string;
			controller_session_id?: string;
			reason?: string;
		},
		signal?: AbortSignal,
	): Promise<{
		worker: HubWorkerRecord;
		settled_task?: HubWorkerTaskView;
		already_exited: boolean;
		event_seq: number;
	}>;
	enqueueInbox(
		payload: {
			worker_id: string;
			kind?: "message" | "system";
			sender?: Record<string, string>;
			body: string;
			controller_session_id?: string;
		},
		signal?: AbortSignal,
	): Promise<{
		worker_id: string;
		inbox_seq: number;
		pending_inbox_count: number;
		event_seq: number;
	}>;
	createTask(
		payload: {
			worker_id: string;
			task_id?: string;
			prompt: string;
			sender?: Record<string, string>;
			controller_session_id?: string;
		},
		signal?: AbortSignal,
	): Promise<CreateHubWorkerTaskResult>;
	getTask(
		taskId: string,
		controllerSessionId?: string,
		signal?: AbortSignal,
	): Promise<HubWorkerTaskView | undefined>;
	status?(signal?: AbortSignal): Promise<{
		hub_id?: string | null;
		defaultBoardId: string | null;
	}>;
	sessionDelivery?(
		payload: Record<string, unknown>,
		signal?: AbortSignal,
	): Promise<Record<string, unknown>>;
	readBoardThread?(
		threadId: string,
		cursor?: string,
		signal?: AbortSignal,
	): Promise<Record<string, unknown> | undefined>;
	subscribe(options?: HubStreamOptions): HubSubscription;
}

function sleepWithSignal(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal.aborted) {
			resolve();
			return;
		}
		const onAbort = () => {
			clearTimeout(timer);
			resolve();
		};
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		timer.unref();
		signal.addEventListener("abort", onAbort, { once: true });
	});
}

class HttpHubClient implements HubBackendClient {
	readonly target: Extract<HubTarget, { mode: "http" }>;
	readonly key: string;

	constructor(target: Extract<HubTarget, { mode: "http" }>) {
		this.target = target;
		this.key = hubTargetKey(target);
	}

	private async requestJson<T>(
		path: string,
		init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
	): Promise<T> {
		const headers: Record<string, string> = {};
		if (this.target.hubId && path.startsWith("/api/"))
			headers["X-Comms-Hub-Id"] = this.target.hubId;
		if (this.target.token)
			headers["Authorization"] = "Bearer " + this.target.token;
		if (init.body !== undefined) headers["Content-Type"] = "application/json";
		const timeout = AbortSignal.timeout(15_000);
		const combined = init.signal
			? AbortSignal.any([init.signal, timeout])
			: timeout;
		const response = await fetch(this.target.url + path, {
			method: init.method ?? "GET",
			headers,
			...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
			signal: combined,
		});
		const text = await response.text();
		let data: unknown;
		try {
			data = text ? JSON.parse(text) : {};
		} catch {
			throw new Error(
				"Hub server returned non-JSON response (" + response.status + ")",
			);
		}
		if (!response.ok) {
			const message =
				data &&
				typeof data === "object" &&
				"error" in data &&
				typeof (data as { error?: unknown }).error === "string"
					? (data as { error: string }).error
					: "Hub server error (" + response.status + ")";
			throw new HubHttpError(response.status, message);
		}
		return data as T;
	}

	registerWorker(payload: HubRegisterPayload, signal?: AbortSignal) {
		return this.requestJson<RegisterHubWorkerResult>(
			"/api/hub/workers/register",
			{
				method: "POST",
				body: payload,
				...(signal ? { signal } : {}),
			},
		);
	}

	listWorkers(filter: HubWorkerFilter = {}, signal?: AbortSignal) {
		const query = new URLSearchParams();
		if (filter.worker_id) query.set("worker_id", filter.worker_id);
		if (filter.controller_session_id)
			query.set("controller_session_id", filter.controller_session_id);
		if (filter.host_id) query.set("host_id", filter.host_id);
		if (filter.backend) query.set("backend", filter.backend);
		if (filter.harness) query.set("harness", filter.harness);
		if (filter.harness_session_id)
			query.set("harness_session_id", filter.harness_session_id);
		if (filter.state) query.set("state", filter.state);
		const suffix = query.toString() ? "?" + query.toString() : "";
		return this.requestJson<{
			workers: HubWorkerRecord[];
			event_seq: number;
			board_seq: number;
		}>("/api/hub/workers" + suffix, {
			...(signal ? { signal } : {}),
		});
	}

	setWorkerWatch(
		payload: {
			worker_id: string;
			watch: boolean;
			controller_session_id?: string;
		},
		signal?: AbortSignal,
	) {
		return this.requestJson<{ worker: HubWorkerRecord; event_seq: number }>(
			"/api/hub/workers/watch",
			{
				method: "POST",
				body: payload,
				...(signal ? { signal } : {}),
			},
		);
	}

	markWorkerExited(
		payload: {
			worker_id: string;
			controller_session_id?: string;
			reason?: string;
		},
		signal?: AbortSignal,
	) {
		return this.requestJson<{
			worker: HubWorkerRecord;
			settled_task?: HubWorkerTaskView;
			already_exited: boolean;
			event_seq: number;
		}>("/api/hub/workers/exit", {
			method: "POST",
			body: payload,
			...(signal ? { signal } : {}),
		});
	}

	enqueueInbox(
		payload: {
			worker_id: string;
			kind?: "message" | "system";
			sender?: Record<string, string>;
			body: string;
			controller_session_id?: string;
		},
		signal?: AbortSignal,
	) {
		return this.requestJson<{
			worker_id: string;
			inbox_seq: number;
			pending_inbox_count: number;
			event_seq: number;
		}>("/api/hub/inbox/enqueue", {
			method: "POST",
			body: payload,
			...(signal ? { signal } : {}),
		});
	}

	createTask(
		payload: {
			worker_id: string;
			task_id?: string;
			prompt: string;
			sender?: Record<string, string>;
			controller_session_id?: string;
		},
		signal?: AbortSignal,
	) {
		return this.requestJson<CreateHubWorkerTaskResult>(
			"/api/hub/tasks/create",
			{
				method: "POST",
				body: payload,
				...(signal ? { signal } : {}),
			},
		);
	}

	async getTask(
		taskId: string,
		controllerSessionId?: string,
		signal?: AbortSignal,
	): Promise<HubWorkerTaskView | undefined> {
		const query = new URLSearchParams({ task_id: taskId });
		if (controllerSessionId)
			query.set("controller_session_id", controllerSessionId);
		const res = await this.requestJson<{ task: HubWorkerTaskView | null }>(
			"/api/hub/tasks?" + query.toString(),
			{ ...(signal ? { signal } : {}) },
		);
		return res.task ?? undefined;
	}
	status(signal?: AbortSignal) {
		return this.requestJson<{
			hub_id?: string | null;
			defaultBoardId: string | null;
		}>("/api/status", {
			...(signal ? { signal } : {}),
		});
	}
	sessionDelivery(payload: Record<string, unknown>, signal?: AbortSignal) {
		return this.requestJson<Record<string, unknown>>("/api/session-delivery", {
			method: "POST",
			body: {
				...(this.target.hubId ? { hub_id: this.target.hubId } : {}),
				...(this.target.boardId ? { board_id: this.target.boardId } : {}),
				...payload,
			},
			...(signal ? { signal } : {}),
		});
	}
	async readBoardThread(
		threadId: string,
		cursor?: string,
		signal?: AbortSignal,
	): Promise<Record<string, unknown>> {
		return this.requestJson<Record<string, unknown>>("/api/call", {
			method: "POST",
			body: {
				...(this.target.hubId ? { hub_id: this.target.hubId } : {}),
				...(this.target.boardId ? { board_id: this.target.boardId } : {}),
				request: {
					action: "read",
					thread: threadId,
					full: true,
					...(cursor ? { cursor } : {}),
				},
			},
			...(signal ? { signal } : {}),
		});
	}

	subscribe(options: HubStreamOptions = {}): HubSubscription {
		const internal = new AbortController();
		const signal = options.signal
			? AbortSignal.any([options.signal, internal.signal])
			: internal.signal;
		let lastEventSeq = options.afterSeq;
		let lastBoardSeq = options.afterBoardSeq;
		const baseDelay = Math.max(50, options.reconnectDelayMs ?? 250);
		const maxDelay = Math.max(baseDelay, options.maxReconnectDelayMs ?? 5_000);
		const idleTimeoutMs = options.idleTimeoutMs ?? 65_000;

		const dispatchFrame = (
			eventName: string,
			dataText: string,
			idText?: string,
		) => {
			if (idText && /^\d+$/.test(idText)) {
				const parsedId = Number.parseInt(idText, 10);
				if (Number.isSafeInteger(parsedId)) {
					lastEventSeq = Math.max(lastEventSeq ?? 0, parsedId);
				}
			}
			if (!dataText) return;
			let parsed: unknown;
			try {
				parsed = JSON.parse(dataText);
			} catch {
				return;
			}
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
				return;
			const obj = parsed as Record<string, unknown>;
			if (eventName === "ready") {
				const eventSeq =
					typeof obj["event_seq"] === "number" ? obj["event_seq"] : 0;
				const boardSeq =
					typeof obj["board_seq"] === "number" ? obj["board_seq"] : 0;
				lastEventSeq = Math.max(lastEventSeq ?? 0, eventSeq);
				lastBoardSeq = Math.max(lastBoardSeq ?? 0, boardSeq);
				options.onReady?.({ event_seq: eventSeq, board_seq: boardSeq });
				return;
			}
			if (eventName === "board_invalidation") {
				const boardSeq =
					typeof obj["board_seq"] === "number" ? obj["board_seq"] : 0;
				lastBoardSeq = Math.max(lastBoardSeq ?? 0, boardSeq);
				options.onBoardInvalidation?.({
					...(typeof obj["board_id"] === "string"
						? { board_id: obj["board_id"] }
						: {}),
					board_seq: boardSeq,
				});
				return;
			}
			if (eventName === "resync") {
				const latestEventSeq =
					typeof obj["latest_event_seq"] === "number"
						? obj["latest_event_seq"]
						: 0;
				const latestBoardSeq =
					typeof obj["latest_board_seq"] === "number"
						? obj["latest_board_seq"]
						: 0;
				lastEventSeq = latestEventSeq;
				lastBoardSeq = latestBoardSeq;
				options.onResync?.({
					latest_event_seq: latestEventSeq,
					latest_board_seq: latestBoardSeq,
					reason: typeof obj["reason"] === "string" ? obj["reason"] : "resync",
				});
				return;
			}
			const ev = obj as unknown as HubEventRecord;
			if (typeof ev.seq === "number") {
				lastEventSeq = Math.max(lastEventSeq ?? 0, ev.seq);
			}
			options.onEvent?.(ev);
		};

		const run = async (): Promise<void> => {
			let attempt = 0;
			while (!signal.aborted) {
				const query = new URLSearchParams();
				if (lastEventSeq !== undefined)
					query.set("after_seq", String(lastEventSeq));
				if (lastBoardSeq !== undefined)
					query.set("after_board_seq", String(lastBoardSeq));
				if (options.controllerSessionId)
					query.set("controller_session_id", options.controllerSessionId);
				if (options.boardId) query.set("board_id", options.boardId);
				const suffix = query.toString() ? "?" + query.toString() : "";
				const headers: Record<string, string> = { Accept: "text/event-stream" };
				if (this.target.hubId) headers["X-Comms-Hub-Id"] = this.target.hubId;
				if (this.target.token)
					headers["Authorization"] = "Bearer " + this.target.token;
				if (lastEventSeq !== undefined)
					headers["Last-Event-ID"] = String(lastEventSeq);
				const idleController = new AbortController();
				let idleTimer: ReturnType<typeof setTimeout> | undefined;
				const resetIdle = () => {
					if (idleTimer) clearTimeout(idleTimer);
					if (idleTimeoutMs <= 0) return;
					idleTimer = setTimeout(() => {
						idleController.abort(new Error("Hub SSE stream idle timeout"));
					}, idleTimeoutMs);
					idleTimer.unref();
				};
				const attemptSignal = AbortSignal.any([signal, idleController.signal]);
				try {
					resetIdle();
					const response = await fetch(
						this.target.url + "/api/hub/events" + suffix,
						{
							method: "GET",
							headers,
							signal: attemptSignal,
						},
					);
					if (!response.ok || !response.body) {
						await response.body?.cancel().catch(() => {});
						throw new Error("Hub SSE stream error (" + response.status + ")");
					}
					attempt = 0;
					const reader = response.body.getReader();
					const decoder = new TextDecoder();
					let buffer = "";
					let eventName = "message";
					let eventId: string | undefined;
					let dataLines: string[] = [];
					try {
						while (!attemptSignal.aborted) {
							const chunk = await reader.read();
							if (chunk.done) break;
							resetIdle();
							buffer += decoder.decode(chunk.value, { stream: true });
							let newlineIndex = buffer.indexOf("\n");
							while (newlineIndex !== -1 && !attemptSignal.aborted) {
								const rawLine = buffer.slice(0, newlineIndex);
								buffer = buffer.slice(newlineIndex + 1);
								const line = rawLine.endsWith("\r")
									? rawLine.slice(0, -1)
									: rawLine;
								if (line === "") {
									if (dataLines.length > 0 && !attemptSignal.aborted) {
										dispatchFrame(eventName, dataLines.join("\n"), eventId);
									}
									eventName = "message";
									eventId = undefined;
									dataLines = [];
								} else if (!line.startsWith(":")) {
									const colon = line.indexOf(":");
									const field = colon === -1 ? line : line.slice(0, colon);
									let val = colon === -1 ? "" : line.slice(colon + 1);
									if (val.startsWith(" ")) val = val.slice(1);
									if (field === "event") eventName = val;
									else if (field === "data") dataLines.push(val);
									else if (field === "id") eventId = val;
								}
								newlineIndex = buffer.indexOf("\n");
							}
						}
					} finally {
						void reader.cancel().catch(() => {});
					}
				} catch (error) {
					if (signal.aborted) break;
					options.onError?.(
						error instanceof Error ? error : new Error(String(error)),
					);
				} finally {
					if (idleTimer) clearTimeout(idleTimer);
				}
				if (signal.aborted) break;
				const delay = Math.min(maxDelay, baseDelay * 2 ** Math.min(attempt, 6));
				attempt += 1;
				await sleepWithSignal(delay, signal);
			}
		};

		const done = run();
		return {
			get lastEventSeq() {
				return lastEventSeq ?? 0;
			},
			get lastBoardSeq() {
				return lastBoardSeq ?? 0;
			},
			close() {
				internal.abort();
			},
			done,
		};
	}
}

const localArchiveListeners = new Map<string, Set<() => void>>();

function notifyLocalArchive(archivePath: string): void {
	const listeners = localArchiveListeners.get(archivePath);
	if (!listeners) return;
	for (const listener of listeners) listener();
}

class LocalHubClient implements HubBackendClient {
	readonly target: Extract<HubTarget, { mode: "local" }>;
	readonly key: string;

	constructor(target: Extract<HubTarget, { mode: "local" }>) {
		this.target = target;
		this.key = hubTargetKey(target);
	}

	private withWriteStore<T>(fn: (store: BoardStore) => T): T {
		mkdirSync(dirname(this.target.archivePath), {
			recursive: true,
			mode: 0o700,
		});
		const store = new BoardStore(this.target.archivePath, true);
		try {
			const result = fn(store);
			notifyLocalArchive(this.target.archivePath);
			return result;
		} finally {
			store.close();
		}
	}

	private withReadStore<T>(fn: (store: BoardStore) => T): T | undefined {
		if (!existsSync(this.target.archivePath)) return undefined;
		const store = new BoardStore(this.target.archivePath, false);
		try {
			return fn(store);
		} finally {
			store.close();
		}
	}

	async registerWorker(payload: HubRegisterPayload, signal?: AbortSignal) {
		signal?.throwIfAborted();
		return this.withWriteStore((store) => store.registerHubWorker(payload));
	}

	async listWorkers(filter: HubWorkerFilter = {}, signal?: AbortSignal) {
		signal?.throwIfAborted();
		return (
			this.withReadStore((store) => {
				const cursors = store.snapshotHubCursors();
				return {
					workers: store.listHubWorkers(filter),
					event_seq: cursors.event_seq,
					board_seq: cursors.board_seq,
				};
			}) ?? { workers: [], event_seq: 0, board_seq: 0 }
		);
	}

	async setWorkerWatch(
		payload: {
			worker_id: string;
			watch: boolean;
			controller_session_id?: string;
		},
		signal?: AbortSignal,
	) {
		signal?.throwIfAborted();
		return this.withWriteStore((store) => store.setHubWorkerWatch(payload));
	}

	async markWorkerExited(
		payload: {
			worker_id: string;
			controller_session_id?: string;
			reason?: string;
		},
		signal?: AbortSignal,
	) {
		signal?.throwIfAborted();
		return this.withWriteStore((store) => store.markHubWorkerExited(payload));
	}

	async enqueueInbox(
		payload: {
			worker_id: string;
			kind?: "message" | "system";
			sender?: Record<string, string>;
			body: string;
			controller_session_id?: string;
		},
		signal?: AbortSignal,
	) {
		signal?.throwIfAborted();
		return this.withWriteStore((store) => store.enqueueHubWorkerInbox(payload));
	}

	async createTask(
		payload: {
			worker_id: string;
			task_id?: string;
			prompt: string;
			sender?: Record<string, string>;
			controller_session_id?: string;
		},
		signal?: AbortSignal,
	) {
		signal?.throwIfAborted();
		return this.withWriteStore((store) => store.createHubWorkerTask(payload));
	}

	async getTask(
		taskId: string,
		controllerSessionId?: string,
		signal?: AbortSignal,
	): Promise<HubWorkerTaskView | undefined> {
		signal?.throwIfAborted();
		return this.withReadStore((store) => {
			const task = store.getHubWorkerTask(taskId);
			if (!task) return undefined;
			if (controllerSessionId) {
				const worker = store.getHubWorker(task.worker_id);
				if (!worker || worker.controller_session_id !== controllerSessionId)
					return undefined;
			}
			return task;
		});
	}

	subscribe(options: HubStreamOptions = {}): HubSubscription {
		const internal = new AbortController();
		const signal = options.signal
			? AbortSignal.any([options.signal, internal.signal])
			: internal.signal;
		const archivePath = this.target.archivePath;
		const archiveDir = dirname(archivePath);
		const archiveName = basename(archivePath);
		let lastEventSeq = options.afterSeq ?? 0;
		let lastBoardSeq = options.afterBoardSeq ?? 0;
		let reader: BoardStore | undefined;
		let lastDataVersion: number | undefined;
		let watcher: FSWatcher | undefined;
		let pollTimer: ReturnType<typeof setInterval> | undefined;
		let closed = false;
		let resolveDone!: () => void;
		const done = new Promise<void>((res) => {
			resolveDone = res;
		});

		const closeReader = () => {
			if (!reader) return;
			try {
				reader.close();
			} catch {
				// Ignore close failure.
			}
			reader = undefined;
			lastDataVersion = undefined;
		};

		const drain = (force: boolean) => {
			if (closed || signal.aborted) return;
			if (!existsSync(archivePath)) return;
			try {
				if (!reader) {
					reader = new BoardStore(archivePath, false);
					lastDataVersion = undefined;
				}
				const version = reader.dataVersion();
				if (
					!force &&
					lastDataVersion !== undefined &&
					version === lastDataVersion
				)
					return;
				lastDataVersion = version;
				while (!closed && !signal.aborted) {
					const page = reader.readHubEventsSince({
						after_seq: lastEventSeq,
						...(options.controllerSessionId
							? { controller_session_id: options.controllerSessionId }
							: {}),
						...(options.boardId ? { board_id: options.boardId } : {}),
						limit: 200,
					});
					if (page.resync_required) {
						lastEventSeq = page.latest_event_seq;
						lastBoardSeq = Math.max(lastBoardSeq, page.latest_board_seq);
						options.onResync?.({
							latest_event_seq: page.latest_event_seq,
							latest_board_seq: page.latest_board_seq,
							reason: "cursor_pruned",
						});
						break;
					}
					if (page.latest_board_seq > lastBoardSeq) {
						lastBoardSeq = page.latest_board_seq;
						options.onBoardInvalidation?.({
							...(options.boardId ? { board_id: options.boardId } : {}),
							board_seq: lastBoardSeq,
						});
					}
					if (page.events.length === 0) {
						lastEventSeq = Math.max(lastEventSeq, page.latest_event_seq);
						break;
					}
					for (const ev of page.events) {
						lastEventSeq = Math.max(lastEventSeq, ev.seq);
						options.onEvent?.(ev);
					}
					if (page.events.length < 200) {
						lastEventSeq = Math.max(lastEventSeq, page.latest_event_seq);
						break;
					}
				}
			} catch (error) {
				closeReader();
				options.onError?.(
					error instanceof Error ? error : new Error(String(error)),
				);
			}
		};

		const listener = () => drain(true);
		let listeners = localArchiveListeners.get(archivePath);
		if (!listeners) {
			listeners = new Set();
			localArchiveListeners.set(archivePath, listeners);
		}
		listeners.add(listener);

		const cleanup = () => {
			if (closed) return;
			closed = true;
			listeners?.delete(listener);
			if (listeners && listeners.size === 0)
				localArchiveListeners.delete(archivePath);
			if (pollTimer) {
				clearInterval(pollTimer);
				pollTimer = undefined;
			}
			try {
				watcher?.close();
			} catch {
				// Ignore.
			}
			watcher = undefined;
			closeReader();
			resolveDone();
		};

		if (signal.aborted) {
			cleanup();
		} else {
			signal.addEventListener("abort", cleanup, { once: true });
			try {
				mkdirSync(archiveDir, { recursive: true, mode: 0o700 });
				watcher = watch(archiveDir, { persistent: false }, (_ev, filename) => {
					if (
						!filename ||
						filename === archiveName ||
						filename === archiveName + "-wal" ||
						filename === archiveName + "-shm"
					) {
						drain(false);
					}
				});
				watcher.on("error", () => {});
			} catch {
				// Fall back to safety interval.
			}
			pollTimer = setInterval(() => drain(false), 1_500);
			pollTimer.unref();
			// Defer initial drain and onReady so caller finishes registering the
			// subscription and wake targets before any event callbacks execute.
			queueMicrotask(() => {
				if (closed || signal.aborted) return;
				try {
					if (existsSync(archivePath) && options.afterSeq === undefined) {
						const cursors = this.withReadStore((store) =>
							store.snapshotHubCursors(options.boardId),
						);
						if (cursors) {
							lastEventSeq = cursors.event_seq;
							lastBoardSeq = cursors.board_seq;
						}
					} else {
						drain(true);
					}
					if (!closed && !signal.aborted)
						options.onReady?.({
							event_seq: lastEventSeq,
							board_seq: lastBoardSeq,
						});
				} catch (error) {
					closeReader();
					options.onError?.(
						error instanceof Error ? error : new Error(String(error)),
					);
				}
			});
		}

		return {
			get lastEventSeq() {
				return lastEventSeq;
			},
			get lastBoardSeq() {
				return lastBoardSeq;
			},
			close() {
				internal.abort();
			},
			done,
		};
	}
}

export function createHubBackendClient(target: HubTarget): HubBackendClient {
	return target.mode === "http"
		? new HttpHubClient(target)
		: new LocalHubClient(target);
}
