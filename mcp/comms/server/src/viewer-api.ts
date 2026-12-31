import {
	BOARD_ID_PATTERN,
	type BoardArchiveReader,
	type BoardStore,
	ensureArchiveBoard,
	NotesStore,
	openBoardArchive,
	readBoardSettings,
	writeBoardSettings,
} from "@howaboua/agent-comms-core";
import { randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";

export const VIEWER_QUERY_PATHS = [
	"/api/status",
	"/api/boards",
	"/api/board",
	"/api/threads",
	"/api/thread",
	"/api/notes/agents",
	"/api/notes/list",
	"/api/notes/read",
	"/api/settings",
	"/api/models",
] as const;

export type ViewerQueryPath = (typeof VIEWER_QUERY_PATHS)[number];

export const VIEWER_MUTATION_ROUTES = {
	"/api/boards": "POST",
	"/api/call": "POST",
	"/api/admin": "POST",
	"/api/settings": "PUT",
} as const;

export type ViewerMutationPath = keyof typeof VIEWER_MUTATION_ROUTES;
export type ViewerMutationMethod =
	(typeof VIEWER_MUTATION_ROUTES)[ViewerMutationPath];

const QUERY_PATH_SET = new Set<string>(VIEWER_QUERY_PATHS);

export class ViewerApiError extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

export function assertViewerQueryPath(path: string): ViewerQueryPath {
	if (!QUERY_PATH_SET.has(path))
		throw new ViewerApiError(400, `Unsupported viewer query path: ${path}`);
	return path as ViewerQueryPath;
}

export function assertViewerMutationRoute(
	method: string,
	path: string,
): { method: ViewerMutationMethod; path: ViewerMutationPath } {
	if (!(path in VIEWER_MUTATION_ROUTES))
		throw new ViewerApiError(400, `Unsupported viewer mutation path: ${path}`);
	const typedPath = path as ViewerMutationPath;
	const expected = VIEWER_MUTATION_ROUTES[typedPath];
	if (method.toUpperCase() !== expected)
		throw new ViewerApiError(
			400,
			`Expected ${expected} for ${typedPath}, got ${method}`,
		);
	return { method: expected, path: typedPath };
}

interface ViewerTargetClient {
	call(
		request: unknown,
		invocationId?: unknown,
		signal?: AbortSignal,
		surface?: "mcp",
	): Promise<Record<string, unknown>>;
	admin(
		operationInput: unknown,
		invocationId?: unknown,
		signal?: AbortSignal,
	): Promise<Record<string, unknown>>;
}

export interface LocalViewerContext {
	archivePath: string;
	notesPath: string;
	protocol: string;
	defaultBoardId?: string | undefined;
	defaultAuthor?: string | undefined;
	clientFor: (
		boardId: string | undefined,
		options?: {
			author?: string;
			sessionRef?: string;
			model?: string;
			allowExternalSessionRouting?: boolean;
		},
	) => ViewerTargetClient;
	listModels: (signal?: AbortSignal) => Promise<unknown>;
	getArchiveReader?: () => BoardArchiveReader;
	tryGetArchiveReader?: () => BoardArchiveReader | undefined;
	getBoardWriter?: () => BoardStore;
	getNotesReader?: () => NotesStore;
	assertHubId?: (expected: string) => string;
}

function parseObject(value: unknown): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value))
		throw new ViewerApiError(400, "Expected JSON object body");
	return value as Record<string, unknown>;
}

function optionalString(value: unknown, field: string): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "string" || !value)
		throw new ViewerApiError(400, `${field} must be a nonempty string`);
	return value;
}

function toSearchParams(
	params?: URLSearchParams | Record<string, string | undefined>,
): URLSearchParams {
	if (params instanceof URLSearchParams) return params;
	const search = new URLSearchParams();
	if (!params) return search;
	for (const [key, value] of Object.entries(params)) {
		if (value !== undefined && value !== "") search.set(key, value);
	}
	return search;
}

function withArchiveReader<T>(
	ctx: LocalViewerContext,
	fn: (reader: BoardArchiveReader) => T,
): T {
	if (ctx.getArchiveReader) return fn(ctx.getArchiveReader());
	const reader = openBoardArchive(ctx.archivePath);
	try {
		return fn(reader);
	} finally {
		reader.close();
	}
}

function withNotesReader<T>(
	ctx: LocalViewerContext,
	fn: (store: NotesStore) => T,
): T {
	if (ctx.getNotesReader) return fn(ctx.getNotesReader());
	const store = new NotesStore(ctx.notesPath, false);
	try {
		return fn(store);
	} finally {
		store.close();
	}
}

export function getViewerQueryEtag(
	ctx: LocalViewerContext,
	rawPath: string,
): string | undefined {
	switch (rawPath) {
		case "/api/status":
		case "/api/boards":
		case "/api/board":
		case "/api/threads":
		case "/api/thread": {
			const reader = ctx.tryGetArchiveReader?.();
			return reader ? `W/"b-${reader.versionToken()}"` : undefined;
		}
		case "/api/notes/agents":
		case "/api/notes/list":
		case "/api/notes/read": {
			const store = ctx.getNotesReader?.();
			return store ? `W/"n-${store.versionToken()}"` : undefined;
		}
		default:
			return undefined;
	}
}

export async function executeLocalViewerQuery(
	ctx: LocalViewerContext,
	rawPath: string,
	rawParams?: URLSearchParams | Record<string, string | undefined>,
	signal?: AbortSignal,
): Promise<unknown> {
	signal?.throwIfAborted();
	const path = assertViewerQueryPath(rawPath);
	const params = toSearchParams(rawParams);

	switch (path) {
		case "/api/status":
			return withArchiveReader(ctx, (reader) => ({
				protocol: ctx.protocol,
				hub_id: reader.hubId(),
				defaultBoardId: ctx.defaultBoardId ?? null,
				...(ctx.defaultAuthor ? { defaultAuthor: ctx.defaultAuthor } : {}),
				boards: reader.index(),
			}));
		case "/api/boards":
			return withArchiveReader(ctx, (reader) => reader.index());
		case "/api/board": {
			const board = params.get("boardId") ?? ctx.defaultBoardId ?? "";
			return withArchiveReader(ctx, (reader) => reader.detail(board));
		}
		case "/api/threads": {
			const board = params.get("boardId") ?? ctx.defaultBoardId ?? "";
			return withArchiveReader(ctx, (reader) => reader.threads(board, params));
		}
		case "/api/thread": {
			const board = params.get("boardId") ?? ctx.defaultBoardId ?? "";
			const id = params.get("id") ?? "";
			return withArchiveReader(ctx, (reader) =>
				reader.thread(board, id, params),
			);
		}
		case "/api/models":
			return await ctx.listModels(signal);
		case "/api/settings":
			return readBoardSettings();
		case "/api/notes/agents":
			return withNotesReader(ctx, (store) => ({ agents: store.listAgents() }));
		case "/api/notes/list": {
			const agent = params.get("agent") || undefined;
			const cursor = params.get("cursor") || undefined;
			const query = params.get("q")?.trim() || undefined;
			return withNotesReader(ctx, (store) =>
				query
					? store.search("/", query, {
							...(agent ? { agent } : {}),
							...(cursor ? { cursor } : {}),
						})
					: store.list("/", {
							...(agent ? { agent } : {}),
							...(cursor ? { cursor } : {}),
						}),
			);
		}
		case "/api/notes/read": {
			const notePath = params.get("path") ?? "";
			if (!notePath) throw new ViewerApiError(400, "path is required");
			return withNotesReader(ctx, (store) => {
				const note = store.getFullNote(notePath);
				if (!note) throw new ViewerApiError(404, `Note not found: ${notePath}`);
				return note;
			});
		}
	}
}

export async function executeLocalViewerMutation(
	ctx: LocalViewerContext,
	rawMethod: string,
	rawPath: string,
	body: unknown,
	signal?: AbortSignal,
): Promise<unknown> {
	signal?.throwIfAborted();
	const { path } = assertViewerMutationRoute(rawMethod, rawPath);

	switch (path) {
		case "/api/boards": {
			const payload = parseObject(body);
			const expectedHubId = optionalString(payload["hub_id"], "hub_id");
			if (expectedHubId !== undefined) {
				if (!ctx.assertHubId)
					throw new ViewerApiError(409, "Hub identity check unavailable");
				ctx.assertHubId(expectedHubId);
			}
			const boardId = optionalString(payload["board_id"], "board_id");
			const ownerFolder = optionalString(
				payload["owner_folder"],
				"owner_folder",
			);
			if (ctx.getBoardWriter) {
				if (boardId !== undefined && !BOARD_ID_PATTERN.test(boardId))
					throw new Error("Invalid Board ID");
				const id = boardId ?? randomUUID();
				const created = ctx
					.getBoardWriter()
					.ensureBoardRow(id, ownerFolder ?? dirname(resolve(ctx.archivePath)));
				return { board_id: id, created };
			}
			return ensureArchiveBoard(ctx.archivePath, boardId, ownerFolder);
		}
		case "/api/settings":
			return writeBoardSettings(body);
		case "/api/call": {
			const payload = parseObject(body);
			const expectedHubId = optionalString(payload["hub_id"], "hub_id");
			if (expectedHubId !== undefined) {
				if (!ctx.assertHubId)
					throw new ViewerApiError(409, "Hub identity check unavailable");
				ctx.assertHubId(expectedHubId);
			}
			const explicitBoardId = optionalString(payload["board_id"], "board_id");
			const boardId = explicitBoardId ?? ctx.defaultBoardId;
			const sessionRef =
				optionalString(payload["session"], "session") ??
				optionalString(payload["session_ref"], "session_ref");
			const author =
				optionalString(payload["author"], "author") ??
				(sessionRef === undefined ? ctx.defaultAuthor : undefined);
			const model = optionalString(payload["model"], "model");
			const surface =
				payload["surface"] === "mcp" ? ("mcp" as const) : undefined;
			const allowExternalSessionRouting =
				surface === "mcp" &&
				(explicitBoardId === undefined ||
					payload["allow_session_board_routing"] === true);
			const client = ctx.clientFor(boardId, {
				...(author ? { author } : {}),
				...(sessionRef ? { sessionRef } : {}),
				...(allowExternalSessionRouting
					? { allowExternalSessionRouting: true }
					: {}),
				...(model ? { model } : {}),
			});
			return client.call(
				payload["request"] ?? {},
				payload["invocation_id"],
				signal,
				surface,
			);
		}
		case "/api/admin": {
			const payload = parseObject(body);
			const expectedHubId = optionalString(payload["hub_id"], "hub_id");
			if (expectedHubId !== undefined) {
				if (!ctx.assertHubId)
					throw new ViewerApiError(409, "Hub identity check unavailable");
				ctx.assertHubId(expectedHubId);
			}
			const boardId =
				optionalString(payload["board_id"], "board_id") ?? ctx.defaultBoardId;
			const author =
				optionalString(payload["author"], "author") ?? ctx.defaultAuthor;
			const model = optionalString(payload["model"], "model");
			const operation = payload["operation"];
			const client = ctx.clientFor(boardId, {
				...(author ? { author } : {}),
				...(model ? { model } : {}),
			});
			return client.admin(operation, payload["invocation_id"], signal);
		}
	}
}

export function normalizeViewerMutationBody(
	path: ViewerMutationPath,
	body: unknown,
	defaults: {
		hubId?: string | undefined;
		boardId?: string | undefined;
		author?: string | undefined;
	},
): unknown {
	if (path !== "/api/call" && path !== "/api/admin") return body;
	const payload = parseObject(body);
	const next: Record<string, unknown> = { ...payload };
	if (next["hub_id"] === undefined && defaults.hubId !== undefined)
		next["hub_id"] = defaults.hubId;
	if (next["board_id"] === undefined && defaults.boardId !== undefined)
		next["board_id"] = defaults.boardId;
	const hasSession =
		next["session"] !== undefined || next["session_ref"] !== undefined;
	if (!hasSession && next["author"] === undefined)
		next["author"] = defaults.author ?? "human";
	return next;
}
