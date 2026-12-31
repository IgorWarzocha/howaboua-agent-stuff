import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
	backfillCommsClientHubId,
	resolveCommsClientConnectionByHubIdWithBackfill,
	SESSION_REF,
} from "@howaboua/agent-comms-core";
import {
	getCommsServerJson,
	postCommsServerJson,
	requireCommsServer,
} from "../../comms-server.js";
import { type BoardServerConfig, resolvePiBoardServer } from "../config.js";
import { type BoardParams, MUTATIONS } from "../contract.js";
import type { BoardHubPin } from "../identity.js";

const POST_ID =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface HubDeliveryEntry {
	message_id: string;
	thread_id: string;
	post_seq?: number;
	author?: string;
	direct?: boolean;
}

interface ServerDeliveryPage {
	hub_id?: string;
	board_id?: string;
	session_ref: string;
	verified?: boolean;
	announcement_pending?: boolean;
	results?: HubDeliveryEntry[];
	has_more?: boolean;
}

interface ServerStatusResponse {
	hub_id?: string | null;
	defaultBoardId?: string | null;
}

function isHubDeliveryEntry(value: unknown): value is HubDeliveryEntry {
	if (!value || typeof value !== "object") return false;
	const item = value as Record<string, unknown>;
	return (
		typeof item["message_id"] === "string" &&
		POST_ID.test(item["message_id"]) &&
		typeof item["thread_id"] === "string" &&
		POST_ID.test(item["thread_id"]) &&
		(item["post_seq"] === undefined ||
			(typeof item["post_seq"] === "number" &&
				Number.isSafeInteger(item["post_seq"]))) &&
		(item["author"] === undefined || typeof item["author"] === "string") &&
		(item["direct"] === undefined || typeof item["direct"] === "boolean")
	);
}

function isDeliveryPage(value: unknown): value is ServerDeliveryPage {
	if (typeof value !== "object" || value === null) return false;
	const page = value as Record<string, unknown>;
	return (
		typeof page["session_ref"] === "string" &&
		SESSION_REF.test(page["session_ref"]) &&
		(page["hub_id"] === undefined || typeof page["hub_id"] === "string") &&
		(page["board_id"] === undefined || typeof page["board_id"] === "string") &&
		(page["verified"] === undefined || typeof page["verified"] === "boolean") &&
		(page["announcement_pending"] === undefined ||
			typeof page["announcement_pending"] === "boolean") &&
		(page["results"] === undefined ||
			(Array.isArray(page["results"]) &&
				page["results"].every(isHubDeliveryEntry))) &&
		(page["has_more"] === undefined || typeof page["has_more"] === "boolean")
	);
}

function assertExpectedIdentity(
	page: ServerDeliveryPage,
	expectedHubId?: string,
	expectedBoardId?: string,
): void {
	if (expectedHubId !== undefined && page.hub_id !== expectedHubId)
		throw new Error(
			page.hub_id
				? `Hub mismatch: expected ${expectedHubId}, got ${page.hub_id}`
				: `Hub did not confirm expected identity ${expectedHubId}`,
		);
	if (expectedBoardId !== undefined && page.board_id !== expectedBoardId)
		throw new Error(
			page.board_id
				? `Board mismatch: expected ${expectedBoardId}, got ${page.board_id}`
				: `Hub did not confirm expected board ${expectedBoardId}`,
		);
}

function sessionKey(
	server: BoardServerConfig,
	hubId: string | undefined,
	boardId: string | undefined,
	sessionId: string,
) {
	return JSON.stringify([server.url, hubId ?? "", boardId ?? "", sessionId]);
}

function postJson<T>(
	server: BoardServerConfig,
	path: string,
	body: unknown,
	signal?: AbortSignal,
): Promise<T> {
	return postCommsServerJson<T>(server, path, body, signal, "Board server");
}

export interface ServerCallOptions {
	hubPin?: BoardHubPin;
	expectedHubId?: string;
	onVerified?: (verified: {
		hubId?: string;
		boardId?: string;
		sessionRef: string;
	}) => void;
}

export class PiServerBoardClient {
	private readonly sessions = new Map<string, string>();

	resolveServer(
		ctx: ExtensionContext,
		hubPin?: BoardHubPin,
	): BoardServerConfig {
		const server = requireCommsServer(ctx, undefined, hubPin?.hubId);
		if (hubPin) {
			return {
				...server,
				hubId: hubPin.hubId,
				boardId: hubPin.boardId,
			};
		}
		return server;
	}

	async resolveServerAsync(
		ctx: ExtensionContext,
		hubPin?: BoardHubPin,
		signal?: AbortSignal,
	): Promise<BoardServerConfig> {
		if (hubPin) {
			const existing = resolvePiBoardServer(
				ctx.sessionManager.getCwd(),
				hubPin.hubId,
			);
			if (!existing) {
				const backfilled =
					await resolveCommsClientConnectionByHubIdWithBackfill(
						hubPin.hubId,
						signal ? { signal } : undefined,
					);
				if (backfilled) {
					return {
						url: backfilled.url,
						...(backfilled.token ? { token: backfilled.token } : {}),
						hubId: hubPin.hubId,
						boardId: hubPin.boardId,
					};
				}
			}
		}
		return this.resolveServer(ctx, hubPin);
	}

	async verifyStatus(
		server: BoardServerConfig,
		expectedHubId?: string,
		signal?: AbortSignal,
	): Promise<{ hubId: string; defaultBoardId?: string }> {
		const status = await getCommsServerJson<ServerStatusResponse>(
			server,
			"/api/status",
			signal,
			"Board server",
		);
		const hubId =
			status && typeof status === "object" && typeof status.hub_id === "string"
				? status.hub_id
				: undefined;
		if (!hubId) throw new Error("Comms server did not report a hub_id");
		if (expectedHubId !== undefined && hubId !== expectedHubId)
			throw new Error(`Hub mismatch: expected ${expectedHubId}, got ${hubId}`);
		try {
			backfillCommsClientHubId(server.url, hubId);
		} catch {
			// Best-effort persistence on read-only configs.
		}
		const defaultBoardId =
			status &&
			typeof status === "object" &&
			typeof status.defaultBoardId === "string" &&
			status.defaultBoardId.length > 0
				? status.defaultBoardId
				: undefined;
		return { hubId, ...(defaultBoardId ? { defaultBoardId } : {}) };
	}

	async join(
		ctx: ExtensionContext,
		input: { hubId: string; boardId: string; nonce: string },
		signal?: AbortSignal,
	): Promise<{
		hubId: string;
		boardId: string;
		sessionRef: string;
		server: BoardServerConfig;
	}> {
		const existing = resolvePiBoardServer(
			ctx.sessionManager.getCwd(),
			input.hubId,
		);
		let server: BoardServerConfig;
		if (existing) {
			server = existing;
		} else {
			const backfilled = await resolveCommsClientConnectionByHubIdWithBackfill(
				input.hubId,
				signal ? { signal } : undefined,
			);
			server = backfilled
				? {
						url: backfilled.url,
						...(backfilled.token ? { token: backfilled.token } : {}),
						...(backfilled.boardId ? { boardId: backfilled.boardId } : {}),
						hubId: input.hubId,
					}
				: requireCommsServer(ctx, undefined, input.hubId);
		}
		const sessionId = ctx.sessionManager.getSessionId();
		const page = await postJson<unknown>(
			server,
			"/api/session-delivery",
			{
				hub_id: input.hubId,
				board_id: input.boardId,
				host: "pi",
				session_id: sessionId,
				proof: input.nonce,
			},
			signal,
		);
		if (!isDeliveryPage(page))
			throw new Error("Board server returned invalid join response");
		assertExpectedIdentity(page, input.hubId, input.boardId);
		this.sessions.set(
			sessionKey(server, input.hubId, input.boardId, sessionId),
			page.session_ref,
		);
		return {
			hubId: input.hubId,
			boardId: input.boardId,
			sessionRef: page.session_ref,
			server: { ...server, hubId: input.hubId, boardId: input.boardId },
		};
	}

	async verifyJoin(
		server: BoardServerConfig,
		input: {
			hubId: string;
			boardId: string;
			sessionRef: string;
			nonce: string;
		},
		signal?: AbortSignal,
	): Promise<void> {
		const page = await postJson<unknown>(
			server,
			"/api/session-delivery",
			{
				hub_id: input.hubId,
				board_id: input.boardId,
				session_ref: input.sessionRef,
				verify_proof: input.nonce,
			},
			signal,
		);
		if (!isDeliveryPage(page))
			throw new Error("Board server returned invalid join verification");
		assertExpectedIdentity(page, input.hubId, input.boardId);
		if (page.session_ref !== input.sessionRef || page.verified !== true)
			throw new Error("Board server did not verify joined session proof");
	}

	async ensureSessionRef(
		server: BoardServerConfig,
		expectedHubId: string | undefined,
		boardId: string | undefined,
		sessionId: string,
		signal?: AbortSignal,
	): Promise<{ sessionRef: string; hubId?: string; boardId?: string }> {
		const key = sessionKey(server, expectedHubId, boardId, sessionId);
		const cached = this.sessions.get(key);
		if (cached)
			return {
				sessionRef: cached,
				...(expectedHubId ? { hubId: expectedHubId } : {}),
				...(boardId ? { boardId } : {}),
			};
		const page = await postJson<unknown>(
			server,
			"/api/session-delivery",
			{
				...(expectedHubId ? { hub_id: expectedHubId } : {}),
				...(boardId ? { board_id: boardId } : {}),
				host: "pi",
				session_id: sessionId,
			},
			signal,
		);
		if (!isDeliveryPage(page))
			throw new Error("Board server returned invalid session enrollment");
		assertExpectedIdentity(page, expectedHubId, boardId);
		const verifiedHubId = page.hub_id ?? expectedHubId;
		const verifiedBoardId = page.board_id ?? boardId;
		this.sessions.set(key, page.session_ref);
		if (verifiedHubId && verifiedBoardId) {
			this.sessions.set(
				sessionKey(server, verifiedHubId, verifiedBoardId, sessionId),
				page.session_ref,
			);
		}
		return {
			sessionRef: page.session_ref,
			...(verifiedHubId ? { hubId: verifiedHubId } : {}),
			...(verifiedBoardId ? { boardId: verifiedBoardId } : {}),
		};
	}

	async readDirectPending(
		server: BoardServerConfig,
		input: {
			hubId?: string;
			boardId?: string;
			sessionId?: string;
			sessionRef?: string;
		},
		signal?: AbortSignal,
	): Promise<{
		hubId?: string;
		boardId?: string;
		sessionRef: string;
		results: HubDeliveryEntry[];
		announcementPending: boolean;
	}> {
		if (!input.sessionRef && !input.sessionId)
			throw new Error("Direct pending read requires sessionId or sessionRef");
		const page = await postJson<unknown>(
			server,
			"/api/session-delivery",
			{
				...(input.hubId ? { hub_id: input.hubId } : {}),
				...(input.boardId ? { board_id: input.boardId } : {}),
				...(input.sessionRef
					? { session_ref: input.sessionRef }
					: { host: "pi", session_id: input.sessionId }),
				direct_only: true,
			},
			signal,
		);
		if (!isDeliveryPage(page))
			throw new Error("Board server returned invalid direct delivery response");
		assertExpectedIdentity(page, input.hubId, input.boardId);
		if (input.sessionRef && page.session_ref !== input.sessionRef)
			throw new Error(
				`Session mismatch: expected ${input.sessionRef}, got ${page.session_ref}`,
			);
		const results = page.results ?? [];
		return {
			...(page.hub_id ? { hubId: page.hub_id } : {}),
			...(page.board_id ? { boardId: page.board_id } : {}),
			sessionRef: page.session_ref,
			results,
			announcementPending: page.announcement_pending === true,
		};
	}

	async acknowledge(
		server: BoardServerConfig,
		input: {
			hubId?: string;
			boardId?: string;
			sessionId: string;
			ids: readonly string[];
			announcement?: boolean;
		},
		signal?: AbortSignal,
	): Promise<void> {
		if (!input.ids.length && !input.announcement) return;
		await postJson(
			server,
			"/api/session-delivery",
			{
				...(input.hubId ? { hub_id: input.hubId } : {}),
				...(input.boardId ? { board_id: input.boardId } : {}),
				host: "pi",
				session_id: input.sessionId,
				ack: [...input.ids],
				...(input.announcement ? { announcement: true } : {}),
			},
			signal,
		);
	}

	clearCache(sessionId?: string) {
		if (!sessionId) {
			this.sessions.clear();
			return;
		}
		for (const key of this.sessions.keys()) {
			const parsed = JSON.parse(key) as [string, string, string, string];
			if (parsed[3] === sessionId) this.sessions.delete(key);
		}
	}

	async execute(
		ctx: ExtensionContext,
		params:
			| (BoardParams & { action: BoardParams["action"] })
			| { action?: never },
		requestId: string,
		options?: ServerCallOptions,
		signal?: AbortSignal,
	): Promise<unknown> {
		const server = this.resolveServer(ctx, options?.hubPin);
		const sessionId = ctx.sessionManager.getSessionId();
		const expectedHubId =
			options?.hubPin?.hubId ?? server.hubId ?? options?.expectedHubId;
		const action = params.action;
		const isReadWithBoard =
			action !== undefined &&
			!MUTATIONS.has(action) &&
			"board" in params &&
			typeof params.board === "string";
		const targetBoard = isReadWithBoard
			? (params.board as string)
			: (options?.hubPin?.boardId ?? server.boardId);
		const requestPayload = isReadWithBoard
			? Object.fromEntries(
					Object.entries(params).filter(([key]) => key !== "board"),
				)
			: params;
		let sessionRef: string | undefined;
		if (action !== undefined && MUTATIONS.has(action)) {
			const enrolled = await this.ensureSessionRef(
				server,
				expectedHubId,
				targetBoard,
				sessionId,
				signal,
			);
			sessionRef = enrolled.sessionRef;
			options?.onVerified?.(enrolled);
		}
		return postJson<Record<string, unknown>>(
			server,
			"/api/call",
			{
				...(expectedHubId ? { hub_id: expectedHubId } : {}),
				...(targetBoard ? { board_id: targetBoard } : {}),
				...(sessionRef ? { session_ref: sessionRef } : {}),
				invocation_id: requestId,
				request: requestPayload,
			},
			signal,
		);
	}

	async catchup(
		pi: ExtensionAPI,
		ctx: ExtensionContext,
		options: ServerCallOptions,
		reportAvailability: (ctx: ExtensionContext, error?: unknown) => void,
	): Promise<{ content: string; accepted: () => void }> {
		const empty = { content: "", accepted: () => {} };
		let server: BoardServerConfig;
		try {
			server = this.resolveServer(ctx, options.hubPin);
		} catch (error) {
			reportAvailability(ctx, error);
			return empty;
		}
		const sessionId = ctx.sessionManager.getSessionId();
		const expectedHubId =
			options.hubPin?.hubId ?? server.hubId ?? options.expectedHubId;
		const expectedBoardId = options.hubPin?.boardId ?? server.boardId;
		try {
			const page = await postJson<unknown>(
				server,
				"/api/session-delivery",
				{
					...(expectedHubId ? { hub_id: expectedHubId } : {}),
					...(expectedBoardId ? { board_id: expectedBoardId } : {}),
					host: "pi",
					session_id: sessionId,
				},
				ctx.signal,
			);
			if (!isDeliveryPage(page))
				throw new Error("Invalid Board server delivery response");
			assertExpectedIdentity(page, expectedHubId, expectedBoardId);
			if (ctx.sessionManager.getSessionId() !== sessionId) return empty;
			const verifiedHubId = page.hub_id ?? expectedHubId;
			const verifiedBoardId = page.board_id ?? expectedBoardId;
			this.sessions.set(
				sessionKey(server, verifiedHubId, verifiedBoardId, sessionId),
				page.session_ref,
			);
			options.onVerified?.({
				...(verifiedHubId ? { hubId: verifiedHubId } : {}),
				...(verifiedBoardId ? { boardId: verifiedBoardId } : {}),
				sessionRef: page.session_ref,
			});
			reportAvailability(ctx);
			const results = page.results ?? [];
			const ids = results.map((post) => post.message_id);
			const nested = pi
				.getActiveTools()
				.some((tool) => ["exec", "code", "notebook"].includes(tool));
			const content = results.length
				? `\n\nUnread board updates→read task-relevant threads: ${[
						...new Set(results.map((post) => post.thread_id)),
					]
						.map((thread) => {
							const args = JSON.stringify({
								action: "read",
								thread,
							});
							return nested ? `tools.board(${args})` : `board ${args}`;
						})
						.join("; ")}`
				: "";
			return {
				content,
				accepted: () => {
					if (!ids.length && page.announcement_pending !== true) return;
					void this.acknowledge(server, {
						...(verifiedHubId ? { hubId: verifiedHubId } : {}),
						...(verifiedBoardId ? { boardId: verifiedBoardId } : {}),
						sessionId,
						ids,
						announcement: page.announcement_pending === true,
					}).catch((error: unknown) => reportAvailability(ctx, error));
				},
			};
		} catch (error) {
			reportAvailability(ctx, error);
			return empty;
		}
	}
}
