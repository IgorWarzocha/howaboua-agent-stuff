import {
	type BindHubWorkerResult,
	BOARD_ACTIONS,
	type BoardAction,
	BOARD_ID_PATTERN,
	type BoardSettings,
	type BoardSummary,
	type ClaimHubWorkerInboxResult,
	type CommsClientConfig,
	type CompleteHubWorkerTaskResult,
	type CreateHubWorkerTaskResult,
	type HubEventRecord,
	type HubEventsPage,
	type HubWorkerBackend,
	type HubWorkerFilter,
	type HubWorkerHarness,
	type HubWorkerRecord,
	type HubWorkerTaskView,
	type RegisterHubWorkerResult,
	resolveCommsClientConnection,
	type StopPeekHubWorkerResult,
} from "@howaboua/agent-comms-core";
import type { McpCommsTarget } from "./mcp.ts";
import {
	assertViewerMutationRoute,
	assertViewerQueryPath,
	normalizeViewerMutationBody,
} from "./viewer-api.ts";

export interface RemoteClientOptions {
	url?: string;
	hubId?: string;
	token?: string;
	boardId?: string;
	author?: string;
	sessionRef?: string;
}

export interface SessionDeliveryPayload {
	hub_id?: string;
	board_id?: string;
	host?: "antigravity" | "claude" | "codex" | "pi";
	session_id?: string;
	session_ref?: string;
	claim?: boolean;
	ack?: string[];
	announcement?: boolean;
	include_notes?: boolean;
	deregister?: boolean;
	proof?: string;
	verify_proof?: string;
	direct_only?: boolean;
}

export interface SessionDeliveryResultEntry {
	message_id: string;
	thread_id: string;
	post_seq: number;
	author: string;
	direct: boolean;
}

export interface SessionDeliveryResponse {
	hub_id?: string | null;
	board_id?: string;
	session_ref?: string;
	verified?: true;
	announcement_pending?: boolean;
	results?: SessionDeliveryResultEntry[];
	recent_notes?: string[];
	has_more?: boolean;
	acknowledged?: boolean;
	deregistered?: boolean;
	[key: string]: unknown;
}

export interface RemoteSummaryCatalog {
	models: {
		provider: string;
		model: string;
		name: string;
		reasoning_levels: string[];
	}[];
}

export interface HubEventStreamOptions {
	afterSeq?: number;
	afterBoardSeq?: number;
	controllerSessionId?: string;
	workerId?: string;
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

export interface HubEventSubscription {
	readonly lastEventSeq: number;
	readonly lastBoardSeq: number;
	close(): void;
	readonly done: Promise<void>;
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

export class RemoteCommsClient implements McpCommsTarget {
	readonly url: string;
	readonly hubId: string | undefined;
	readonly token: string | undefined;
	readonly boardId: string | undefined;
	readonly author: string | undefined;
	readonly sessionRef: string | undefined;
	readonly pinnedSession: boolean;
	readonly actions: readonly BoardAction[];
	private readonly explicitBoardId: boolean;

	constructor(
		config: CommsClientConfig,
		sessionRef?: string,
		options?: { explicitBoardId?: boolean },
	) {
		this.url = config.url;
		this.hubId = config.hubId;
		this.token = config.token;
		this.boardId = config.boardId;
		this.author = config.author;
		this.sessionRef = sessionRef;
		this.pinnedSession = sessionRef !== undefined;
		this.explicitBoardId = options?.explicitBoardId ?? false;
		this.actions =
			config.boardId !== undefined || !this.pinnedSession
				? BOARD_ACTIONS
				: ["list"];
	}

	static fromEnvironment(options?: RemoteClientOptions): RemoteCommsClient {
		const resolved = resolveCommsClientConnection(options);
		if (!resolved)
			throw new Error(
				"No Comms server configured. Run `agent-comms setup` or set AGENT_COMMS_URL / --archive.",
			);
		return new RemoteCommsClient(resolved, options?.sessionRef, {
			explicitBoardId: options?.boardId !== undefined,
		});
	}

	private async requestJson<T>(
		path: string,
		init: {
			method?: string;
			body?: unknown;
			signal?: AbortSignal;
			hubIdOverride?: string;
		} = {},
	): Promise<T> {
		const headers: Record<string, string> = {};
		const effectiveHubId = init.hubIdOverride ?? this.hubId;
		if (effectiveHubId && path.startsWith("/api/"))
			headers["X-Comms-Hub-Id"] = effectiveHubId;
		if (this.token) headers["Authorization"] = `Bearer ${this.token}`;
		if (init.body !== undefined) headers["Content-Type"] = "application/json";
		const response = await fetch(`${this.url}${path}`, {
			method: init.method ?? "GET",
			headers,
			...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
			signal: init.signal ?? AbortSignal.timeout(330_000),
		});
		const text = await response.text();
		let data: unknown;
		try {
			data = text ? JSON.parse(text) : {};
		} catch {
			throw new Error(
				`Comms server returned non-JSON response (${response.status})`,
			);
		}
		if (!response.ok) {
			const message =
				data &&
				typeof data === "object" &&
				"error" in data &&
				typeof data.error === "string"
					? data.error
					: `Comms server error (${response.status})`;
			throw new Error(message);
		}
		return data as T;
	}

	health(signal?: AbortSignal) {
		return this.requestJson<{ ok: boolean; protocol: string }>("/health", {
			signal: signal ?? AbortSignal.timeout(5_000),
		});
	}

	status(signal?: AbortSignal) {
		return this.requestJson<{
			hub_id?: string | null;
			defaultBoardId: string | null;
			boards: BoardSummary[];
		}>("/api/status", {
			signal: signal ?? AbortSignal.timeout(5_000),
		});
	}

	listBoards(signal?: AbortSignal) {
		return this.requestJson<BoardSummary[]>("/api/boards", {
			signal: signal ?? AbortSignal.timeout(5_000),
		});
	}

	createBoard(boardId?: string, signal?: AbortSignal) {
		return this.requestJson<{ board_id: string; created: boolean }>(
			"/api/boards",
			{
				method: "POST",
				body: boardId ? { board_id: boardId } : {},
				signal: signal ?? AbortSignal.timeout(10_000),
			},
		);
	}

	listModels(signal?: AbortSignal) {
		return this.requestJson<RemoteSummaryCatalog>("/api/models", {
			signal: signal ?? AbortSignal.timeout(15_000),
		});
	}

	readSettings(signal?: AbortSignal) {
		return this.requestJson<BoardSettings>("/api/settings", {
			signal: signal ?? AbortSignal.timeout(5_000),
		});
	}

	writeSettings(settings: unknown, signal?: AbortSignal) {
		return this.requestJson<BoardSettings>("/api/settings", {
			method: "PUT",
			body: settings,
			signal: signal ?? AbortSignal.timeout(5_000),
		});
	}

	sessionDelivery(payload: SessionDeliveryPayload, signal?: AbortSignal) {
		return this.requestJson<SessionDeliveryResponse>("/api/session-delivery", {
			method: "POST",
			body: {
				...(this.hubId ? { hub_id: this.hubId } : {}),
				...(this.boardId ? { board_id: this.boardId } : {}),
				...payload,
			},
			signal: signal ?? AbortSignal.timeout(4_000),
		});
	}

	async call(
		request: unknown = {},
		invocationId?: unknown,
		signal?: AbortSignal,
		surface?: "mcp",
	): Promise<Record<string, unknown>> {
		return this.requestJson<Record<string, unknown>>("/api/call", {
			method: "POST",
			body: {
				...(this.hubId ? { hub_id: this.hubId } : {}),
				...(this.boardId ? { board_id: this.boardId } : {}),
				...(this.boardId && !this.explicitBoardId && surface === "mcp"
					? { allow_session_board_routing: true }
					: {}),
				...(this.author ? { author: this.author } : {}),
				...(this.sessionRef ? { session_ref: this.sessionRef } : {}),
				...(invocationId !== undefined ? { invocation_id: invocationId } : {}),
				...(surface ? { surface } : {}),
				request,
			},
			...(signal ? { signal } : {}),
		});
	}

	async callNotes(
		request: unknown = {},
		signal?: AbortSignal,
		surface?: "mcp",
	): Promise<Record<string, unknown>> {
		return this.requestJson<Record<string, unknown>>("/api/notes/call", {
			method: "POST",
			body: {
				...(this.hubId ? { hub_id: this.hubId } : {}),
				...(this.author ? { author: this.author } : {}),
				...(this.sessionRef ? { session_ref: this.sessionRef } : {}),
				...(surface ? { surface } : {}),
				request,
			},
			...(signal ? { signal } : {}),
		});
	}

	async viewerQuery(
		rawPath: string,
		params?: Record<string, string | undefined>,
		signal?: AbortSignal,
	): Promise<unknown> {
		const path = assertViewerQueryPath(rawPath);
		const query = new URLSearchParams();
		if (params) {
			for (const [key, value] of Object.entries(params)) {
				if (value !== undefined && value !== "") query.set(key, value);
			}
		}
		if (
			(path === "/api/board" ||
				path === "/api/threads" ||
				path === "/api/thread") &&
			!query.has("boardId") &&
			this.boardId
		)
			query.set("boardId", this.boardId);
		const suffix = query.toString() ? `?${query.toString()}` : "";
		const data = await this.requestJson<unknown>(`${path}${suffix}`, {
			...(signal ? { signal } : {}),
		});
		if (
			path === "/api/status" &&
			data &&
			typeof data === "object" &&
			!Array.isArray(data)
		) {
			const record = data as Record<string, unknown>;
			return {
				...record,
				defaultBoardId: this.boardId ?? record["defaultBoardId"] ?? null,
				defaultAuthor: this.author ?? record["defaultAuthor"] ?? null,
			};
		}
		return data;
	}

	async viewerMutate(
		rawMethod: string,
		rawPath: string,
		body: unknown,
		signal?: AbortSignal,
	): Promise<unknown> {
		const route = assertViewerMutationRoute(rawMethod, rawPath);
		const normalized = normalizeViewerMutationBody(route.path, body, {
			hubId: this.hubId,
			boardId: this.boardId,
			author: this.author,
		});
		return this.requestJson<unknown>(route.path, {
			method: route.method,
			body: normalized,
			...(signal ? { signal } : {}),
		});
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
		const suffix = query.toString() ? `?${query.toString()}` : "";
		return this.requestJson<{
			workers: HubWorkerRecord[];
			event_seq: number;
			board_seq: number;
		}>(`/api/hub/workers${suffix}`, {
			signal: signal ?? AbortSignal.timeout(10_000),
		});
	}

	registerWorker(
		payload: {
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
		},
		signal?: AbortSignal,
	) {
		return this.requestJson<RegisterHubWorkerResult>(
			"/api/hub/workers/register",
			{
				method: "POST",
				body: payload,
				signal: signal ?? AbortSignal.timeout(10_000),
			},
		);
	}

	bindWorker(
		payload: {
			worker_id?: string;
			host_id?: string;
			backend?: HubWorkerBackend;
			terminal_id?: string;
			harness: HubWorkerHarness;
			harness_session_id: string;
			bind_token?: string;
			enroll_board?: boolean;
		},
		signal?: AbortSignal,
	) {
		return this.requestJson<BindHubWorkerResult>("/api/hub/workers/bind", {
			method: "POST",
			body: payload,
			signal: signal ?? AbortSignal.timeout(4_000),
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
				signal: signal ?? AbortSignal.timeout(10_000),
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
			signal: signal ?? AbortSignal.timeout(10_000),
		});
	}

	enqueueWorkerInbox(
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
			signal: signal ?? AbortSignal.timeout(10_000),
		});
	}

	claimWorkerInbox(
		payload: {
			worker_id?: string;
			harness?: HubWorkerHarness;
			harness_session_id?: string;
			limit?: number;
		},
		signal?: AbortSignal,
	) {
		return this.requestJson<ClaimHubWorkerInboxResult>("/api/hub/inbox/claim", {
			method: "POST",
			body: payload,
			signal: signal ?? AbortSignal.timeout(4_000),
		});
	}

	stopPeekWorker(
		payload: {
			worker_id?: string;
			harness?: HubWorkerHarness;
			harness_session_id?: string;
			latest_reply?: string;
			termination_reason?: string;
			continuation_active?: boolean;
		},
		signal?: AbortSignal,
	) {
		return this.requestJson<StopPeekHubWorkerResult>("/api/hub/stop-peek", {
			method: "POST",
			body: payload,
			signal: signal ?? AbortSignal.timeout(4_000),
		});
	}

	createWorkerTask(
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
				signal: signal ?? AbortSignal.timeout(10_000),
			},
		);
	}

	completeWorkerTask(
		payload: {
			task_id: string;
			task_token: string;
			status: "done" | "blocked";
			summary: string;
		},
		signal?: AbortSignal,
	) {
		return this.requestJson<CompleteHubWorkerTaskResult>(
			"/api/hub/tasks/complete",
			{
				method: "POST",
				body: payload,
				signal: signal ?? AbortSignal.timeout(10_000),
			},
		);
	}

	completeTask(
		payload: {
			task_id: string;
			task_token: string;
			status: "done" | "blocked";
			summary: string;
			hub_id?: string;
		},
		signal?: AbortSignal,
	) {
		const requestedHubId = payload.hub_id?.trim() || undefined;
		if (requestedHubId) {
			if (!BOARD_ID_PATTERN.test(requestedHubId))
				throw new Error("Invalid hub_id");
			if (this.hubId && requestedHubId !== this.hubId) {
				throw new Error(
					`Task completion hub_id ${requestedHubId} does not match pinned Hub ${this.hubId}.`,
				);
			}
		}
		const wirePayload = {
			task_id: payload.task_id,
			task_token: payload.task_token,
			status: payload.status,
			summary: payload.summary,
		};
		if (requestedHubId && !this.hubId) {
			return this.requestJson<CompleteHubWorkerTaskResult>(
				"/api/hub/tasks/complete",
				{
					method: "POST",
					body: wirePayload,
					hubIdOverride: requestedHubId,
					signal: signal ?? AbortSignal.timeout(10_000),
				},
			);
		}
		return this.completeWorkerTask(wirePayload, signal);
	}

	getWorkerTask(
		taskId: string,
		controllerSessionId?: string,
		signal?: AbortSignal,
	) {
		const query = new URLSearchParams({ task_id: taskId });
		if (controllerSessionId)
			query.set("controller_session_id", controllerSessionId);
		return this.requestJson<{ task: HubWorkerTaskView | null }>(
			`/api/hub/tasks?${query.toString()}`,
			{ signal: signal ?? AbortSignal.timeout(10_000) },
		);
	}
	catchupHubEvents(
		options: {
			after_seq?: number;
			controller_session_id?: string;
			worker_id?: string;
			board_id?: string;
			limit?: number;
		} = {},
		signal?: AbortSignal,
	) {
		const query = new URLSearchParams();
		if (options.after_seq !== undefined)
			query.set("after_seq", String(options.after_seq));
		if (options.controller_session_id)
			query.set("controller_session_id", options.controller_session_id);
		if (options.worker_id) query.set("worker_id", options.worker_id);
		if (options.board_id) query.set("board_id", options.board_id);
		if (options.limit !== undefined) query.set("limit", String(options.limit));
		const suffix = query.toString() ? `?${query.toString()}` : "";
		return this.requestJson<HubEventsPage>(`/api/hub/events/catchup${suffix}`, {
			signal: signal ?? AbortSignal.timeout(10_000),
		});
	}

	subscribeHubEvents(
		options: HubEventStreamOptions = {},
	): HubEventSubscription {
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
				if (options.workerId) query.set("worker_id", options.workerId);
				if (options.boardId) query.set("board_id", options.boardId);
				const suffix = query.toString() ? `?${query.toString()}` : "";
				const headers: Record<string, string> = { Accept: "text/event-stream" };
				if (this.hubId) headers["X-Comms-Hub-Id"] = this.hubId;
				if (this.token) headers["Authorization"] = `Bearer ${this.token}`;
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
					const response = await fetch(`${this.url}/api/hub/events${suffix}`, {
						method: "GET",
						headers,
						signal: attemptSignal,
					});
					if (!response.ok || !response.body) {
						await response.body?.cancel().catch(() => {});
						throw new Error(`Hub SSE stream error (${response.status})`);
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
