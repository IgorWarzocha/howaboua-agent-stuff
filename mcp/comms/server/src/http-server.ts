import { timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import {
	createServer,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import {
	type CommsServerConfig,
	executeBoardSessionDelivery,
	HUB_WORKER_BACKENDS,
	HUB_WORKER_HARNESSES,
	HUB_WORKER_STATES,
	HubIdMismatchError,
	type HubWorkerBackend,
	type HubWorkerFilter,
	type HubWorkerHarness,
	type HubWorkerState,
	isLoopbackHost,
	SessionProofVerificationError,
} from "@howaboua/agent-comms-core";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createCommsClient, listBoardSummaryModels } from "./api.ts";
import { resolveCommsArchivePaths } from "./archive-paths.ts";
import { HubEventBroadcaster } from "./hub-events.ts";
import { createCommsMcpServer } from "./mcp.ts";
import { ServerClosureRunner } from "./queue-worker.ts";
import { CommsStorePool } from "./store-pool.ts";
import {
	executeLocalViewerMutation,
	executeLocalViewerQuery,
	getViewerQueryEtag,
	type LocalViewerContext,
	VIEWER_MUTATION_ROUTES,
	VIEWER_QUERY_PATHS,
	ViewerApiError,
} from "./viewer-api.ts";

const PROTOCOL = "agent-comms/1";
const MAX_BODY_BYTES = 512 * 1024;
const QUERY_PATHS = new Set<string>(VIEWER_QUERY_PATHS);

const WEB_ASSETS = new Map<string, readonly [string, string]>([
	["/", ["../web/index.html", "text/html; charset=utf-8"]],
	["/app.js", ["../dist/web/app.js", "text/javascript; charset=utf-8"]],
	["/style.css", ["../web/style.css", "text/css; charset=utf-8"]],
]);

function checkBearer(req: IncomingMessage, token: string | undefined): boolean {
	if (!token) return true;
	const header = req.headers.authorization;
	if (!header?.startsWith("Bearer ")) return false;
	const provided = Buffer.from(header.slice(7));
	const expected = Buffer.from(token);
	return (
		provided.length === expected.length && timingSafeEqual(provided, expected)
	);
}

async function readJsonBody(
	req: IncomingMessage,
	maxBytes = MAX_BODY_BYTES,
): Promise<unknown> {
	const rawType = req.headers["content-type"];
	const mediaType =
		typeof rawType === "string"
			? rawType.split(";", 1)[0]?.trim().toLowerCase()
			: undefined;
	if (mediaType !== "application/json")
		throw new HttpError(415, "Content-Type must be application/json");
	const chunks: Buffer[] = [];
	let bytes = 0;
	// Leave the socket open long enough to respond with 413 on overflow.
	for await (const chunk of req.iterator({ destroyOnReturn: false })) {
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		bytes += buf.length;
		if (bytes > maxBytes)
			throw new HttpError(413, `Request body exceeds ${maxBytes / 1024} KiB`);
		chunks.push(buf);
	}
	const raw = new TextDecoder("utf-8", { fatal: true }).decode(
		Buffer.concat(chunks, bytes),
	);
	return raw.trim() ? JSON.parse(raw) : {};
}

class HttpError extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

function writeJson(
	res: ServerResponse,
	status: number,
	value: unknown,
	headers?: Record<string, string>,
): void {
	res.writeHead(status, {
		"Content-Type": "application/json; charset=utf-8",
		...headers,
	});
	res.end(JSON.stringify(value));
}

function parseObject(value: unknown): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value))
		throw new HttpError(400, "Expected JSON object body");
	return value as Record<string, unknown>;
}

function optionalString(value: unknown, field: string): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "string" || !value)
		throw new HttpError(400, `${field} must be a nonempty string`);
	return value;
}

function parseOptionalNonNegInt(
	value: string | null | undefined,
	field: string,
): number | undefined {
	if (value === undefined || value === null || value === "") return undefined;
	if (!/^\d+$/.test(value))
		throw new HttpError(400, field + " must be a non-negative integer");
	const parsed = Number.parseInt(value, 10);
	if (!Number.isSafeInteger(parsed) || parsed < 0)
		throw new HttpError(400, field + " must be a non-negative integer");
	return parsed;
}

function checkRequestOrigin(
	req: IncomingMessage,
	requireLoopbackHost: boolean,
): { status: number; message: string } | undefined {
	const rawHost = req.headers.host;
	const hostUrl =
		typeof rawHost === "string" && rawHost.trim()
			? URL.parse(`http://${rawHost}`)
			: null;
	if (requireLoopbackHost && (!hostUrl || !isLoopbackHost(hostUrl.hostname)))
		return { status: 403, message: "Invalid Host header" };
	const rawOrigin = req.headers.origin;
	if (rawOrigin !== undefined) {
		const origin = typeof rawOrigin === "string" ? URL.parse(rawOrigin) : null;
		if (
			!origin ||
			!hostUrl ||
			(origin.protocol !== "http:" && origin.protocol !== "https:") ||
			origin.host !== hostUrl.host
		)
			return { status: 403, message: "Cross-origin request forbidden" };
	}
	return undefined;
}

export async function startCommsHttpServer(config: CommsServerConfig) {
	if (!isLoopbackHost(config.host) && !config.token)
		throw new Error(
			"Refusing to bind non-loopback address without a bearer token",
		);
	const { archivePath, notesPath } = resolveCommsArchivePaths(
		config.archivePath,
		config.notesPath,
	);
	const pool = new CommsStorePool(archivePath, notesPath);
	if (existsSync(archivePath) && !pool.getArchiveReader().hubId())
		pool.getBoardWriter();
	const runner = new ServerClosureRunner(archivePath);
	const abortAll = new AbortController();
	const hubEvents = new HubEventBroadcaster(archivePath, pool, abortAll.signal);

	function clientFor(
		boardId: string | undefined,
		options?: {
			author?: string;
			sessionRef?: string;
			model?: string;
			allowExternalSessionRouting?: boolean;
		},
	) {
		return createCommsClient({
			archivePath,
			notesPath,
			...(boardId === undefined ? {} : { boardId }),
			...(options?.author ? { author: options.author } : {}),
			...(options?.sessionRef ? { sessionRef: options.sessionRef } : {}),
			...(options?.allowExternalSessionRouting
				? { allowExternalSessionRouting: true }
				: {}),
			...(options?.model ? { summary: { model: options.model } } : {}),
			useSavedSettings: true,
			stores: pool,
			onClosureQueued: (queuedBoard) => runner.kick(queuedBoard),
		});
	}

	function assertExpectedHubId(expectedHubId: string): void {
		if (!existsSync(archivePath))
			throw new HttpError(409, "Hub archive does not exist");
		pool.getBoardReader().assertHubId(expectedHubId);
	}

	const server = createServer((req, res) => {
		res.setHeader("Cache-Control", "no-store");
		res.setHeader("Referrer-Policy", "no-referrer");
		res.setHeader("X-Content-Type-Options", "nosniff");
		res.setHeader(
			"Content-Security-Policy",
			"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
		);
		void handle(req, res).catch((error: unknown) => {
			if (res.headersSent) {
				res.destroy();
				return;
			}
			const status =
				error instanceof ViewerApiError || error instanceof HttpError
					? error.status
					: error instanceof HubIdMismatchError
						? 409
						: error instanceof SessionProofVerificationError
							? 403
							: 400;
			writeJson(res, status, {
				error: error instanceof Error ? error.message : String(error),
			});
		});
	});
	server.headersTimeout = 10_000;
	server.requestTimeout = 360_000;
	server.maxHeadersCount = 50;

	const viewerContext: LocalViewerContext = {
		archivePath,
		notesPath,
		protocol: PROTOCOL,
		defaultBoardId: config.defaultBoardId,
		clientFor,
		listModels: listBoardSummaryModels,
		getArchiveReader: () => pool.getArchiveReader(),
		tryGetArchiveReader: () => pool.tryGetArchiveReader(),
		getBoardWriter: () => pool.getBoardWriter(),
		getNotesReader: () => pool.getNotesReader(),
		assertHubId: (expected) => {
			assertExpectedHubId(expected);
			return expected;
		},
	};

	function requestSignal(res: ServerResponse, timeoutMs?: number): AbortSignal {
		const controller = new AbortController();
		res.once("close", () => controller.abort());
		return AbortSignal.any([
			abortAll.signal,
			controller.signal,
			...(timeoutMs === undefined ? [] : [AbortSignal.timeout(timeoutMs)]),
		]);
	}

	const requireLoopbackHost = isLoopbackHost(config.host);

	async function handle(
		req: IncomingMessage,
		res: ServerResponse,
	): Promise<void> {
		const originError = checkRequestOrigin(req, requireLoopbackHost);
		if (originError) {
			writeJson(res, originError.status, { error: originError.message });
			return;
		}
		const url = new URL(req.url ?? "/", "http://localhost");
		if (req.method === "GET" && url.pathname === "/health") {
			writeJson(res, 200, { ok: true, protocol: PROTOCOL });
			return;
		}
		if (url.pathname === "/mcp" || url.pathname.startsWith("/api/")) {
			if (!checkBearer(req, config.token)) {
				writeJson(res, 401, { error: "Unauthorized" });
				return;
			}
			const expectedHubId = req.headers["x-comms-hub-id"];
			if (typeof expectedHubId === "string") assertExpectedHubId(expectedHubId);
		}

		if (url.pathname === "/mcp") {
			const headerBoard =
				req.headers["x-comms-board"] ?? req.headers["x-board-id"];
			const explicitBoardId =
				url.searchParams.get("board") ??
				(typeof headerBoard === "string" && headerBoard
					? headerBoard
					: undefined);
			const boardId = explicitBoardId ?? config.defaultBoardId;
			const authorHeader =
				req.headers["x-comms-author"] ?? req.headers["x-board-author"];
			const author =
				typeof authorHeader === "string" && authorHeader
					? authorHeader
					: undefined;
			const sessionHeader =
				req.headers["x-comms-session"] ?? req.headers["x-board-session"];
			const sessionRef =
				typeof sessionHeader === "string" && sessionHeader
					? sessionHeader
					: undefined;
			const parsedBody =
				req.method === "POST" ? await readJsonBody(req) : undefined;
			const client = clientFor(boardId, {
				...(author ? { author } : {}),
				...(sessionRef ? { sessionRef } : {}),
				...(explicitBoardId === undefined
					? { allowExternalSessionRouting: true }
					: {}),
			});
			const mcpServer = createCommsMcpServer(client, {
				enableApp:
					url.searchParams.get("app") === "1" ||
					req.headers["x-comms-app"] === "1",
			});
			const transport = new StreamableHTTPServerTransport({
				enableJsonResponse: true,
			});
			res.once("close", () => {
				void transport.close();
				void mcpServer.close();
			});
			await mcpServer.connect(transport);
			await transport.handleRequest(req, res, parsedBody);
			if (req.method === "POST") hubEvents.notify();
			return;
		}

		if (req.method === "GET" && QUERY_PATHS.has(url.pathname)) {
			const etag = getViewerQueryEtag(viewerContext, url.pathname);
			if (etag && req.headers["if-none-match"] === etag) {
				res.writeHead(304, { ETag: etag });
				res.end();
				return;
			}
			const timeoutMs = url.pathname === "/api/models" ? 15_000 : undefined;
			const result = await executeLocalViewerQuery(
				viewerContext,
				url.pathname,
				url.searchParams,
				requestSignal(res, timeoutMs),
			);
			const responseEtag =
				etag ?? getViewerQueryEtag(viewerContext, url.pathname);
			writeJson(
				res,
				200,
				result,
				responseEtag ? { ETag: responseEtag } : undefined,
			);
			return;
		}

		if (
			req.method &&
			url.pathname in VIEWER_MUTATION_ROUTES &&
			VIEWER_MUTATION_ROUTES[
				url.pathname as keyof typeof VIEWER_MUTATION_ROUTES
			] === req.method
		) {
			const body = await readJsonBody(req);
			const result = await executeLocalViewerMutation(
				viewerContext,
				req.method,
				url.pathname,
				body,
				requestSignal(res),
			);
			hubEvents.notify();
			const status =
				url.pathname === "/api/boards" &&
				result &&
				typeof result === "object" &&
				"created" in result &&
				result.created === true
					? 201
					: 200;
			writeJson(res, status, result);
			return;
		}

		if (req.method === "POST" && url.pathname === "/api/notes/call") {
			const payload = parseObject(await readJsonBody(req, Infinity));
			const expectedHubId = optionalString(payload["hub_id"], "hub_id");
			if (expectedHubId !== undefined) assertExpectedHubId(expectedHubId);
			const author = optionalString(payload["author"], "author");
			const sessionRef =
				optionalString(payload["session"], "session") ??
				optionalString(payload["session_ref"], "session_ref");
			const surface =
				payload["surface"] === "mcp" ? ("mcp" as const) : undefined;
			const client = clientFor(undefined, {
				...(author ? { author } : {}),
				...(sessionRef ? { sessionRef } : {}),
			});
			const request = payload["request"] ?? {};
			const result = await client.callNotes(
				request,
				requestSignal(res),
				surface,
			);
			writeJson(res, 200, result);
			return;
		}

		if (req.method === "POST" && url.pathname === "/api/session-delivery") {
			const payload = parseObject(await readJsonBody(req));
			const expectedHubId = optionalString(payload["hub_id"], "hub_id");
			const boardId =
				optionalString(payload["board_id"], "board_id") ??
				config.defaultBoardId;
			if (!boardId)
				throw new HttpError(400, "board_id is required for session delivery");
			const includeNotes = payload["include_notes"] === true;
			const isReadOnly =
				payload["verify_proof"] !== undefined ||
				payload["direct_only"] === true;
			const isDeregister = payload["deregister"] === true;
			if (expectedHubId !== undefined) assertExpectedHubId(expectedHubId);
			const { board_id: _ignored, ...request } = payload;
			const store = isReadOnly
				? pool.getBoardReader()
				: pool.getBoardWriter(boardId);
			const delivery = executeBoardSessionDelivery(store, boardId, request);
			if (
				includeNotes &&
				!isReadOnly &&
				!isDeregister &&
				"session_ref" in delivery &&
				typeof delivery.session_ref === "string"
			) {
				const recent_notes = pool
					.getNotesReader()
					.recentNotes(delivery.session_ref, 5)
					.map((note) => note.path);
				writeJson(res, 200, { ...delivery, recent_notes });
				return;
			}
			writeJson(res, 200, delivery);
			return;
		}

		if (req.method === "GET" && url.pathname === "/api/hub/workers") {
			const filter: HubWorkerFilter = {};
			const workerId = url.searchParams.get("worker_id");
			if (workerId) filter.worker_id = workerId;
			const controllerId = url.searchParams.get("controller_session_id");
			if (controllerId) filter.controller_session_id = controllerId;
			const hostId = url.searchParams.get("host_id");
			if (hostId) filter.host_id = hostId;
			const backendParam = url.searchParams.get("backend");
			if (backendParam) {
				if (!(HUB_WORKER_BACKENDS as readonly string[]).includes(backendParam))
					throw new HttpError(400, "Invalid backend filter");
				filter.backend = backendParam as HubWorkerBackend;
			}
			const harnessParam = url.searchParams.get("harness");
			if (harnessParam) {
				if (!(HUB_WORKER_HARNESSES as readonly string[]).includes(harnessParam))
					throw new HttpError(400, "Invalid harness filter");
				filter.harness = harnessParam as HubWorkerHarness;
			}
			const harnessSessionId = url.searchParams.get("harness_session_id");
			if (harnessSessionId) filter.harness_session_id = harnessSessionId;
			const stateParam = url.searchParams.get("state");
			if (stateParam) {
				if (
					stateParam !== "all" &&
					!(HUB_WORKER_STATES as readonly string[]).includes(stateParam)
				)
					throw new HttpError(400, "Invalid state filter");
				filter.state = stateParam as HubWorkerState | "all";
			}
			if (!existsSync(archivePath)) {
				writeJson(res, 200, { workers: [], event_seq: 0, board_seq: 0 });
				return;
			}
			writeJson(res, 200, pool.getBoardReader().snapshotHubWorkers(filter));
			return;
		}

		if (req.method === "GET" && url.pathname === "/api/hub/events") {
			const headerLastId = req.headers["last-event-id"];
			const rawAfterSeq =
				url.searchParams.get("after_seq") ??
				(typeof headerLastId === "string" ? headerLastId.trim() : undefined);
			const afterSeq = parseOptionalNonNegInt(rawAfterSeq, "after_seq");
			const afterBoardSeq = parseOptionalNonNegInt(
				url.searchParams.get("after_board_seq"),
				"after_board_seq",
			);
			const controllerSessionId =
				url.searchParams.get("controller_session_id") ?? undefined;
			const workerId = url.searchParams.get("worker_id") ?? undefined;
			const boardId = url.searchParams.get("board_id") ?? undefined;
			hubEvents.subscribe(req, res, {
				...(afterSeq !== undefined ? { afterSeq } : {}),
				...(afterBoardSeq !== undefined ? { afterBoardSeq } : {}),
				...(controllerSessionId ? { controllerSessionId } : {}),
				...(workerId ? { workerId } : {}),
				...(boardId ? { boardId } : {}),
			});
			return;
		}

		if (req.method === "GET" && url.pathname === "/api/hub/events/catchup") {
			const afterSeq =
				parseOptionalNonNegInt(
					url.searchParams.get("after_seq"),
					"after_seq",
				) ?? 0;
			const limit = parseOptionalNonNegInt(
				url.searchParams.get("limit"),
				"limit",
			);
			const controllerSessionId =
				url.searchParams.get("controller_session_id") ?? undefined;
			const workerId = url.searchParams.get("worker_id") ?? undefined;
			const boardId = url.searchParams.get("board_id") ?? undefined;
			if (!existsSync(archivePath)) {
				writeJson(res, 200, {
					events: [],
					latest_event_seq: 0,
					latest_board_seq: 0,
					resync_required: afterSeq > 0,
				});
				return;
			}
			const page = pool.getBoardReader().readHubEventsSince({
				after_seq: afterSeq,
				...(controllerSessionId
					? { controller_session_id: controllerSessionId }
					: {}),
				...(workerId ? { worker_id: workerId } : {}),
				...(boardId ? { board_id: boardId } : {}),
				...(limit !== undefined ? { limit } : {}),
			});
			writeJson(res, 200, page);
			return;
		}

		if (req.method === "POST" && url.pathname === "/api/hub/workers/register") {
			const payload = parseObject(await readJsonBody(req));
			if (
				payload["board_thread_id"] !== undefined &&
				payload["board_id"] === undefined &&
				config.defaultBoardId
			) {
				payload["board_id"] = config.defaultBoardId;
			}
			const result = pool.getBoardWriter().registerHubWorker(payload);
			hubEvents.notify();
			writeJson(res, result.created ? 201 : 200, result);
			return;
		}

		if (req.method === "POST" && url.pathname === "/api/hub/workers/bind") {
			const payload = parseObject(await readJsonBody(req));
			if (!existsSync(archivePath)) {
				writeJson(res, 200, { found: false, bound: false });
				return;
			}
			const probe = pool.getBoardReader().peekHubWorkerBind(payload);
			if (!probe.found) {
				writeJson(res, 200, { found: false, bound: false });
				return;
			}
			if (!probe.needsWrite && probe.worker) {
				writeJson(res, 200, {
					found: true,
					worker: probe.worker,
					bound: false,
					event_seq: pool.getBoardReader().latestHubEventSeq(),
				});
				return;
			}
			const result = pool.getBoardWriter().bindHubWorker(payload);
			if (result.bound) hubEvents.notify();
			writeJson(res, 200, result);
			return;
		}

		if (req.method === "POST" && url.pathname === "/api/hub/workers/watch") {
			const payload = parseObject(await readJsonBody(req));
			const result = pool.getBoardWriter().setHubWorkerWatch(payload);
			hubEvents.notify();
			writeJson(res, 200, result);
			return;
		}

		if (req.method === "POST" && url.pathname === "/api/hub/workers/exit") {
			const payload = parseObject(await readJsonBody(req));
			const result = pool.getBoardWriter().markHubWorkerExited(payload);
			if (!result.already_exited) hubEvents.notify();
			writeJson(res, 200, result);
			return;
		}

		if (req.method === "POST" && url.pathname === "/api/hub/inbox/enqueue") {
			const payload = parseObject(await readJsonBody(req));
			const result = pool.getBoardWriter().enqueueHubWorkerInbox(payload);
			hubEvents.notify();
			writeJson(res, 200, result);
			return;
		}

		if (req.method === "POST" && url.pathname === "/api/hub/inbox/claim") {
			const payload = parseObject(await readJsonBody(req));
			if (!existsSync(archivePath)) {
				writeJson(res, 200, { found: false, items: [], has_more: false });
				return;
			}
			const fast = pool.getBoardReader().peekHubWorkerClaimEmpty(payload);
			if (fast) {
				writeJson(res, 200, fast);
				return;
			}
			const result = pool.getBoardWriter().claimHubWorkerInbox(payload);
			writeJson(res, 200, result);
			return;
		}

		if (req.method === "POST" && url.pathname === "/api/hub/stop-peek") {
			const payload = parseObject(await readJsonBody(req));
			if (
				!existsSync(archivePath) ||
				!pool.getBoardReader().hasHubStopTarget(payload)
			) {
				writeJson(res, 200, {
					found: false,
					should_continue: false,
					pending_inbox_count: 0,
					pending_board_count: 0,
					latest_reply_saved: false,
				});
				return;
			}
			const result = pool.getBoardWriter().stopPeekHubWorker(payload);
			if (result.found) hubEvents.notify();
			writeJson(res, 200, result);
			return;
		}

		if (req.method === "POST" && url.pathname === "/api/hub/tasks/create") {
			const payload = parseObject(await readJsonBody(req));
			const result = pool.getBoardWriter().createHubWorkerTask(payload);
			hubEvents.notify();
			writeJson(res, 201, result);
			return;
		}

		if (req.method === "POST" && url.pathname === "/api/hub/tasks/complete") {
			const payload = parseObject(await readJsonBody(req));
			const result = pool.getBoardWriter().completeHubWorkerTask(payload);
			if (!result.duplicate) hubEvents.notify();
			writeJson(res, 200, result);
			return;
		}

		if (req.method === "GET" && url.pathname === "/api/hub/tasks") {
			const taskId = url.searchParams.get("task_id")?.trim();
			if (!taskId) {
				writeJson(res, 400, { error: "task_id is required" });
				return;
			}
			const controllerSessionId =
				url.searchParams.get("controller_session_id") ?? undefined;
			if (!existsSync(archivePath)) {
				writeJson(res, 200, { task: null });
				return;
			}
			const reader = pool.getBoardReader();
			const task = reader.getHubWorkerTask(taskId);
			if (!task) {
				writeJson(res, 200, { task: null });
				return;
			}
			if (controllerSessionId) {
				const worker = reader.getHubWorker(task.worker_id);
				if (!worker || worker.controller_session_id !== controllerSessionId) {
					writeJson(res, 200, { task: null });
					return;
				}
			}
			writeJson(res, 200, { task });
			return;
		}
		if (req.method === "GET") {
			const asset = WEB_ASSETS.get(url.pathname);
			if (asset) {
				const content = await readFile(new URL(asset[0], import.meta.url));
				res.writeHead(200, { "Content-Type": asset[1] });
				res.end(content);
				return;
			}
		}

		writeJson(res, 404, { error: "Not found" });
	}

	await new Promise<void>((resolveListen, rejectListen) => {
		server.once("error", rejectListen);
		server.listen(config.port, config.host, () => {
			server.removeListener("error", rejectListen);
			resolveListen();
		});
	});
	runner.kickAll();
	return {
		server,
		address: server.address(),
		async close() {
			abortAll.abort();
			hubEvents.close();
			await runner.stop();
			pool.close();
			server.close();
			server.closeAllConnections();
		},
	};
}
