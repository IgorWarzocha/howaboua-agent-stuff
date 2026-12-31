import { randomUUID } from "node:crypto";
import {
	AUTHOR_LABEL_PATTERN,
	BOARD_ACTIONS,
	BOARD_ID_PATTERN,
	type BoardAction,
	BoardStore,
	boardActionHelp,
	boardHelp,
	checkMutationBudget,
	type CompleteHubWorkerTaskResult,
	MUTATIONS,
	NOTES_MUTATIONS,
	NotesStore,
	notesHelp,
	parseBoardRequest,
	parseNotesRequest,
	readBoardSettings,
	resolveSummaryModel,
	SESSION_REF,
	type ThreadStatus,
	validateMutation,
} from "@howaboua/agent-comms-core";
import { closeArchiveThread } from "./archive-closure.ts";
import { resolveCommsArchivePaths } from "./archive-paths.ts";
import type { CommsStoreHandles } from "./store-pool.ts";
import {
	executeLocalViewerMutation,
	executeLocalViewerQuery,
	type LocalViewerContext,
} from "./viewer-api.ts";

export { BOARD_SUMMARY_REASONING } from "@howaboua/agent-comms-core";

export interface CommsClientOptions {
	archivePath: string;
	notesPath?: string;
	boardId?: string;
	/** Local attribution label, not a Pi identity. Defaults to agent-comms. */
	author?: string;
	/** Registered host session ref. */
	sessionRef?: string;
	/** Allow shared MCP calls carrying an external /session/<hex> ref to route to its registered board. */
	allowExternalSessionRouting?: boolean;
	/** Load local summary defaults for the selected board. */
	useSavedSettings?: boolean;
	onClosureQueued?: (boardId: string) => void;
	/** Optional long-lived store pool owned by a host server. */
	stores?: CommsStoreHandles;
	summary?: {
		/** Pi provider and model ID, separated by the first slash. */
		model?: string;
		reasoning?: string;
	};
}

const piOnlyFields = ["board", "agent"];
const EXTERNAL_SESSION_REF = /^\/session\/[0-9a-f]{32}$/;

export type BoardAdminOperation =
	| {
			op: "set_status";
			thread_id: string;
			status: ThreadStatus;
			comment: string;
	  }
	| { op: "delete_thread"; thread_id: string }
	| {
			op: "queue_thread";
			thread_id: string;
			status: Exclude<ThreadStatus, "open">;
			comment: string;
	  }
	| { op: "cancel_queue"; thread_id: string }
	| { op: "retry_queue"; thread_id: string };

export async function listBoardSummaryModels(signal?: AbortSignal) {
	return (await import("./pi-summary.ts")).listBoardSummaryModels(signal);
}

function requireUuid(value: unknown, field: string): string {
	if (
		typeof value !== "string" ||
		!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
			value,
		)
	)
		throw new Error(`${field} must be a full UUID`);
	return value.toLowerCase();
}

function parseAdminOperation(input: unknown): BoardAdminOperation {
	if (!input || typeof input !== "object" || Array.isArray(input))
		throw new Error("Expected an admin operation object");
	const record = input as Record<string, unknown>;
	const op = record["op"];
	const thread_id = requireUuid(record["thread_id"], "thread_id");
	if (op === "delete_thread" || op === "cancel_queue" || op === "retry_queue")
		return { op, thread_id };
	const comment = record["comment"];
	if (typeof comment !== "string") throw new Error("comment must be a string");
	if (op === "set_status") {
		const status = record["status"];
		if (status !== "open" && status !== "completed" && status !== "abandoned")
			throw new Error("Invalid thread status");
		return { op, thread_id, status, comment };
	}
	if (op === "queue_thread") {
		const status = record["status"];
		if (status !== "completed" && status !== "abandoned")
			throw new Error("queue_thread requires completed or abandoned status");
		return { op, thread_id, status, comment };
	}
	throw new Error("Unknown admin operation");
}

function extractSessionActor(
	request: unknown,
	defaultActor: string,
	pinnedSessionRef: string | undefined,
): { actor: string; inner: unknown } {
	let actor = defaultActor;
	let inner = request;
	if (request && typeof request === "object" && !Array.isArray(request)) {
		const { session, session_ref, ...rest } = request as Record<
			string,
			unknown
		>;
		if (
			session !== undefined &&
			session_ref !== undefined &&
			session !== session_ref
		)
			throw new Error("Conflicting session values provided");
		const chosen = session ?? session_ref;
		if (chosen !== undefined) {
			if (
				typeof chosen !== "string" ||
				!SESSION_REF.test(chosen) ||
				(pinnedSessionRef !== undefined && pinnedSessionRef !== chosen)
			)
				throw new Error("Use your host-provided session");
			actor = chosen;
		}
		inner = rest;
	}
	return { actor, inner };
}

/** Bind action execution to explicit Board & Notes filesystem archives. */
export function createCommsClient(options: CommsClientOptions) {
	const { archivePath: path, notesPath: notesArchivePath } =
		resolveCommsArchivePaths(options.archivePath, options.notesPath);
	const {
		boardId,
		author = "agent-comms",
		summary,
		sessionRef,
		onClosureQueued,
		stores,
	} = options;
	if (boardId !== undefined && !BOARD_ID_PATTERN.test(boardId))
		throw new Error('Invalid board ID. Copy it from list(of="boards").');
	if (!AUTHOR_LABEL_PATTERN.test(author))
		throw new Error(
			"Author label must be 1-64 letters, digits, underscores or hyphens",
		);
	if (sessionRef !== undefined && !SESSION_REF.test(sessionRef))
		throw new Error("Use a registered session");
	if (sessionRef !== undefined && options.author !== undefined)
		throw new Error("Use either an author label or a registered session");
	const defaultActor = sessionRef ?? `/external/${author}`;
	const modelOverride = summary?.model;
	const reasoningOverride = summary?.reasoning;
	const savedSummary =
		options.useSavedSettings &&
		boardId !== undefined &&
		modelOverride === undefined
			? readBoardSettings().summary
			: null;
	const selected = resolveSummaryModel(
		modelOverride === undefined ? savedSummary?.model : modelOverride,
		reasoningOverride === undefined
			? savedSummary?.reasoning
			: reasoningOverride,
	);
	const actions: readonly BoardAction[] =
		boardId === undefined && sessionRef !== undefined
			? ["list"]
			: [...BOARD_ACTIONS];

	function describeActions(
		surface?: "mcp",
		actor = defaultActor,
		targetBoardId = boardId,
	) {
		const targetActions: readonly BoardAction[] =
			targetBoardId === undefined ? ["list"] : [...BOARD_ACTIONS];
		return {
			board_id: targetBoardId ?? null,
			author: targetBoardId === undefined ? null : actor,
			actions:
				targetBoardId === undefined
					? { list: "of=boards cursor?" }
					: Object.fromEntries(
							targetActions.map((action) => [
								action,
								boardActionHelp(action, piOnlyFields),
							]),
						),
			rules:
				targetBoardId === undefined
					? {
							scope: 'list(of="boards") → pick board in client settings',
						}
					: {
							...(surface === "mcp"
								? {
										organization:
											"Channels: workstreams. Threads: focused topics. Reuse matches.",
										links:
											"Recipient has board access → link. Otherwise inline findings, state, next actions.",
									}
								: {}),
							...boardHelp.rules,
							status: selected
								? "completed|abandoned → nonblank text, queues summary. Closed → reopen before reply."
								: "completed|abandoned → nonblank text. Closed → reopen before reply.",
							subagents:
								"No inherited subscriptions. Delegating → pass channel or thread, instruct read or subscribe.",
							...(sessionRef === undefined
								? {
										session:
											"Pass host session → attributes posts and subscriptions. Attribution only, not auth.",
									}
								: {}),
						},
		};
	}

	function withBoardReader<T>(fn: (store: BoardStore) => T): T {
		if (stores) return fn(stores.getBoardReader());
		const store = new BoardStore(path, false);
		try {
			return fn(store);
		} finally {
			store.close();
		}
	}

	function withBoardWriter<T>(
		targetBoard: string,
		fn: (store: BoardStore) => T,
	): T {
		if (stores) return fn(stores.getBoardWriter(targetBoard));
		const store = new BoardStore(path, true, [], targetBoard);
		try {
			return fn(store);
		} finally {
			store.close();
		}
	}

	function withNotesStore<T>(
		writable: boolean,
		fn: (store: NotesStore) => T,
	): T {
		if (stores)
			return fn(writable ? stores.getNotesWriter() : stores.getNotesReader());
		const store = new NotesStore(notesArchivePath, writable);
		try {
			return fn(store);
		} finally {
			store.close();
		}
	}

	function resolveTargetBoard(
		actor: string,
		surface?: "mcp",
	): string | undefined {
		const canRouteExternal =
			sessionRef === undefined &&
			EXTERNAL_SESSION_REF.test(actor) &&
			(options.allowExternalSessionRouting === true ||
				(boardId === undefined && surface === "mcp"));
		if (!canRouteExternal) return boardId;
		return withBoardReader((store) => {
			if (boardId !== undefined && store.hasRegisteredSession(boardId, actor))
				return boardId;
			return store.resolveExternalSessionBoard(actor) ?? boardId;
		});
	}

	async function call(
		request: unknown = {},
		invocationId?: unknown,
		signal?: AbortSignal,
		surface?: "mcp",
	): Promise<Record<string, unknown>> {
		signal?.throwIfAborted();
		const { actor, inner } = extractSessionActor(
			request,
			defaultActor,
			sessionRef,
		);
		request = inner;
		const needsSessionCheck = SESSION_REF.test(actor);
		const targetBoardId = needsSessionCheck
			? resolveTargetBoard(actor, surface)
			: boardId;
		if (needsSessionCheck && targetBoardId === undefined)
			throw new Error("Select a board to bind a session");
		const params = parseBoardRequest(request, piOnlyFields);
		if (params.action === undefined) {
			if (needsSessionCheck && targetBoardId !== undefined) {
				withBoardReader((store) => {
					if (!store.hasRegisteredSession(targetBoardId, actor))
						throw new Error("Session not registered in this board");
				});
			}
			return describeActions(surface, actor, targetBoardId);
		}
		if (params.board !== undefined)
			throw new Error(
				"Select the board in client settings, not board in a request",
			);
		if (params.agent !== undefined)
			throw new Error("Use your session to change your own subscriptions");
		if (targetBoardId === undefined) {
			if (params.action !== "list" || params.of !== "boards")
				throw new Error(
					'Select a board in client settings, or use list(of="boards")',
				);
			return withBoardReader(
				(store) => store.read(undefined, params, false).value,
			);
		}
		if (params.author !== undefined && !params.author.startsWith("/"))
			throw new Error("Copy the full author reference from a post");

		if (!MUTATIONS.has(params.action)) {
			return withBoardReader((store) => {
				if (
					needsSessionCheck &&
					!store.hasRegisteredSession(targetBoardId, actor)
				)
					throw new Error("Session not registered in this board");
				return store.read(targetBoardId, params, true).value;
			});
		}

		validateMutation(params);
		checkMutationBudget(actor, params);
		const scope = {
			source: "archive",
			boardId: targetBoardId,
			agentName: actor,
			invocationNamespace: actor,
			members: [],
		} as const;
		const requestId =
			typeof invocationId === "string" && invocationId
				? invocationId
				: randomUUID();
		return withBoardWriter(targetBoardId, (store) => {
			if (
				needsSessionCheck &&
				!store.hasRegisteredSession(targetBoardId, actor)
			)
				throw new Error("Session not registered in this board");
			if (params.action !== "status")
				return store.execute(scope, params, requestId).value;
			const result = store.executeArchiveStatus(
				scope,
				params,
				requestId,
				selected,
			);
			if ("queued" in result && result.queued === true)
				onClosureQueued?.(targetBoardId);
			return result;
		});
	}

	async function admin(
		operationInput: unknown,
		invocationId?: unknown,
		signal?: AbortSignal,
	): Promise<Record<string, unknown>> {
		signal?.throwIfAborted();
		if (boardId === undefined)
			throw new Error("Admin operations require a selected board");
		const operation = parseAdminOperation(operationInput);
		const scope = {
			source: "archive",
			boardId,
			agentName: defaultActor,
			invocationNamespace: defaultActor,
			members: [],
		} as const;
		const requestId =
			typeof invocationId === "string" && invocationId
				? invocationId
				: randomUUID();
		if (operation.op === "delete_thread") {
			return withBoardWriter(boardId, (store) =>
				store.adminDeleteThread(scope, operation.thread_id, requestId),
			);
		}
		if (operation.op === "cancel_queue") {
			return withBoardWriter(boardId, (store) =>
				store.adminCancelQueue(boardId, operation.thread_id),
			);
		}
		if (operation.op === "retry_queue") {
			return withBoardWriter(boardId, (store) => {
				const result = store.adminRetryQueue(boardId, operation.thread_id);
				onClosureQueued?.(boardId);
				return result;
			});
		}
		if (operation.op === "queue_thread") {
			if (!selected)
				throw new Error("Queueing a thread requires a summary model");
			if (!operation.comment.trim())
				throw new Error("Closing a thread requires nonblank text");
			return withBoardWriter(boardId, (store) => {
				const result = store.enqueueArchiveClosure(
					scope,
					{
						thread_id: operation.thread_id,
						status: operation.status,
						comment: operation.comment,
					},
					selected,
					requestId,
				);
				onClosureQueued?.(boardId);
				return result;
			});
		}
		if (!operation.comment.trim())
			throw new Error("A nonblank status comment is required");
		if (operation.status === "open") {
			return withBoardWriter(
				boardId,
				(store) =>
					store.execute(
						scope,
						{
							action: "status",
							thread: operation.thread_id,
							status: "open",
							text: operation.comment,
						},
						requestId,
					).value,
			);
		}
		return closeArchiveThread(
			path,
			scope,
			{
				thread_id: operation.thread_id,
				status: operation.status,
				comment: operation.comment,
			},
			requestId,
			selected,
			signal,
		);
	}

	function describeNotesActions(actor = defaultActor) {
		return {
			agent: actor,
			actions: notesHelp.actions,
			rules: notesHelp.rules,
		};
	}

	async function callNotes(
		request: unknown = {},
		signal?: AbortSignal,
		_surface?: "mcp",
	): Promise<Record<string, unknown>> {
		signal?.throwIfAborted();
		const { actor, inner } = extractSessionActor(
			request,
			defaultActor,
			sessionRef,
		);
		const params = parseNotesRequest(inner);
		if (params.action === undefined) return describeNotesActions(actor);
		const writable = NOTES_MUTATIONS.has(params.action);
		return withNotesStore(writable, (store) => store.execute(actor, params));
	}

	const viewerContext: LocalViewerContext = {
		archivePath: path,
		notesPath: notesArchivePath,
		protocol: "agent-comms/local",
		defaultBoardId: boardId,
		defaultAuthor: options.author ?? "human",
		clientFor: (targetBoard, clientOpts) =>
			createCommsClient({
				archivePath: path,
				notesPath: notesArchivePath,
				...(targetBoard !== undefined ? { boardId: targetBoard } : {}),
				...(clientOpts?.author ? { author: clientOpts.author } : {}),
				...(clientOpts?.sessionRef
					? { sessionRef: clientOpts.sessionRef }
					: {}),
				...(clientOpts?.allowExternalSessionRouting
					? { allowExternalSessionRouting: true }
					: {}),
				...(clientOpts?.model ? { summary: { model: clientOpts.model } } : {}),
				...(options.useSavedSettings ? { useSavedSettings: true } : {}),
				...(onClosureQueued ? { onClosureQueued } : {}),
			}),
		listModels: listBoardSummaryModels,
		assertHubId: (expected) =>
			withBoardReader((store) => store.assertHubId(expected)),
	};

	return {
		actions: Object.freeze(actions),
		pinnedSession: sessionRef !== undefined,
		call,
		callNotes,
		completeTask: async (
			payload: {
				task_id: string;
				task_token: string;
				status: "done" | "blocked";
				summary: string;
				hub_id?: string;
			},
			signal?: AbortSignal,
		): Promise<CompleteHubWorkerTaskResult> => {
			signal?.throwIfAborted();
			const requestedHubId = payload.hub_id?.trim() || undefined;
			if (requestedHubId && !BOARD_ID_PATTERN.test(requestedHubId))
				throw new Error("Invalid hub_id");
			const wirePayload = {
				task_id: payload.task_id,
				task_token: payload.task_token,
				status: payload.status,
				summary: payload.summary,
			};
			if (stores) {
				const writer = stores.getBoardWriter();
				if (requestedHubId) writer.assertHubId(requestedHubId);
				return writer.completeHubWorkerTask(wirePayload);
			}
			const store = new BoardStore(path, true);
			try {
				if (requestedHubId) store.assertHubId(requestedHubId);
				return store.completeHubWorkerTask(wirePayload);
			} finally {
				store.close();
			}
		},
		admin,
		describeActions,
		describeNotesActions,
		viewerQuery: (
			queryPath: string,
			params?: Record<string, string | undefined>,
			signal?: AbortSignal,
		) => executeLocalViewerQuery(viewerContext, queryPath, params, signal),
		viewerMutate: (
			method: string,
			mutatePath: string,
			body: unknown,
			signal?: AbortSignal,
		) =>
			executeLocalViewerMutation(
				viewerContext,
				method,
				mutatePath,
				body,
				signal,
			),
	};
}

export type CommsClient = ReturnType<typeof createCommsClient>;
