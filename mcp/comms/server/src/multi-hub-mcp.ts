import {
	BOARD_ACTIONS,
	type BoardAction,
	BOARD_ID_PATTERN,
	boardActionHelp,
	boardHelp,
	type CommsClientConfig,
	type CompleteHubWorkerTaskResult,
	listCommsClientHubs,
	notesHelp,
	resolveCommsClientConnection,
	resolveCommsClientConnectionByHubIdWithBackfill,
	SESSION_REF,
} from "@howaboua/agent-comms-core";
import { readAgySessionBinding, readAgyTaskBinding } from "./agy-bindings.ts";
import { RemoteCommsClient } from "./http-client.ts";
import type { McpCommsTarget } from "./mcp.ts";

const PI_ONLY_FIELDS = ["board", "agent"];

function extractRequestSessionRef(request: unknown): string | undefined {
	if (!request || typeof request !== "object" || Array.isArray(request))
		return undefined;
	const record = request as Record<string, unknown>;
	const session =
		typeof record["session"] === "string" ? record["session"] : undefined;
	const sessionRef =
		typeof record["session_ref"] === "string"
			? record["session_ref"]
			: undefined;
	if (
		session !== undefined &&
		sessionRef !== undefined &&
		session !== sessionRef
	)
		throw new Error("Conflicting session values provided");
	const chosen = session ?? sessionRef;
	return chosen && SESSION_REF.test(chosen) ? chosen : undefined;
}

async function resolveTrustedHubConnection(
	hubId: string,
	boardId: string | undefined,
	signal?: AbortSignal,
): Promise<CommsClientConfig> {
	const resolved =
		resolveCommsClientConnection({
			hubId,
			...(boardId ? { boardId } : {}),
		}) ??
		(await resolveCommsClientConnectionByHubIdWithBackfill(hubId, {
			...(boardId ? { boardId } : {}),
			timeoutMs: 2_500,
			...(signal ? { signal } : {}),
		}));
	if (!resolved) {
		throw new Error(
			`No trusted route configured for Agent Comms Hub ${hubId}.`,
		);
	}
	return boardId ? { ...resolved, boardId } : resolved;
}

export function createMultiHubMcpTarget(options: {
	defaultConnection?: CommsClientConfig;
	explicitBoardId?: string;
}): McpCommsTarget {
	const actions: readonly BoardAction[] = BOARD_ACTIONS;
	const explicitBoardId = options.explicitBoardId;
	const defaultClient = options.defaultConnection
		? new RemoteCommsClient(options.defaultConnection, undefined, {
				explicitBoardId: explicitBoardId !== undefined,
			})
		: undefined;

	async function resolveForSession(
		sessionRef: string | undefined,
		signal?: AbortSignal,
	): Promise<RemoteCommsClient> {
		if (sessionRef) {
			const bound = readAgySessionBinding(sessionRef);
			if (bound) {
				if (
					explicitBoardId !== undefined &&
					bound.boardId !== undefined &&
					bound.boardId !== explicitBoardId
				) {
					throw new Error(
						`Session ${sessionRef} is bound to board ${bound.boardId}, which conflicts with explicit --board ${explicitBoardId}.`,
					);
				}
				const targetBoardId = explicitBoardId ?? bound.boardId;
				const connection = await resolveTrustedHubConnection(
					bound.hubId,
					targetBoardId,
					signal,
				);
				return new RemoteCommsClient(connection, undefined, {
					explicitBoardId: explicitBoardId !== undefined,
				});
			}
		}
		if (defaultClient) return defaultClient;
		throw new Error(
			'No default Agent Comms Hub configured. Pass your hook-provided session ({"session":"/session/..."}) or configure a default Hub with `agent-comms hub add <url> --default`.',
		);
	}

	return {
		actions,
		pinnedSession: false,
		canRememberSession(sessionRef: string): boolean {
			// Never leak a shared-daemon AGY-bound or multi-hub session into process-wide memory.
			if (!defaultClient) return false;
			try {
				if (listCommsClientHubs().length > 1) return false;
				return readAgySessionBinding(sessionRef) === undefined;
			} catch {
				return false;
			}
		},
		describeActions(surface?: "mcp"): Record<string, unknown> {
			return {
				board_id: explicitBoardId ?? defaultClient?.boardId ?? null,
				author: null,
				actions: Object.fromEntries(
					actions.map((action) => [
						action,
						boardActionHelp(action, PI_ONLY_FIELDS),
					]),
				),
				rules: {
					...(surface === "mcp"
						? {
								organization:
									"Channels: workstreams. Threads: focused topics. Reuse matches.",
								links:
									"Recipient has board access → link. Otherwise inline findings, state, next actions.",
							}
						: {}),
					...boardHelp.rules,
					session:
						'Pass your host-provided session ({"session":"/session/..."}) on board and notes calls.',
				},
			};
		},
		describeNotesActions(): Record<string, unknown> {
			return {
				agent: null,
				actions: notesHelp.actions,
				rules: notesHelp.rules,
			};
		},
		async call(
			request: unknown,
			invocationId?: unknown,
			signal?: AbortSignal,
			surface?: "mcp",
		): Promise<Record<string, unknown>> {
			const sessionRef = extractRequestSessionRef(request);
			const client = await resolveForSession(sessionRef, signal);
			return client.call(request, invocationId, signal, surface);
		},
		async callNotes(
			request: unknown,
			signal?: AbortSignal,
			surface?: "mcp",
		): Promise<Record<string, unknown>> {
			const sessionRef = extractRequestSessionRef(request);
			const client = await resolveForSession(sessionRef, signal);
			return client.callNotes(request, signal, surface);
		},
		async completeTask(
			payload: {
				task_id: string;
				task_token: string;
				status: "done" | "blocked";
				summary: string;
				hub_id?: string;
			},
			signal?: AbortSignal,
		): Promise<CompleteHubWorkerTaskResult> {
			const explicitHubId = payload.hub_id?.trim() || undefined;
			if (explicitHubId && !BOARD_ID_PATTERN.test(explicitHubId)) {
				throw new Error("Invalid hub_id");
			}
			let bound: ReturnType<typeof readAgyTaskBinding>;
			if (explicitHubId) {
				try {
					bound = readAgyTaskBinding(payload.task_id);
				} catch (error) {
					console.error(
						`Agent Comms: unable to cross-check AGY route cache: ${error instanceof Error ? error.message : String(error)}`,
					);
				}
			} else {
				bound = readAgyTaskBinding(payload.task_id);
			}
			if (explicitHubId && bound && bound.hubId !== explicitHubId) {
				throw new Error(
					`Task ${payload.task_id} is bound to hub ${bound.hubId}, which conflicts with hub_id ${explicitHubId}.`,
				);
			}
			const targetHubId = explicitHubId ?? bound?.hubId;
			const wirePayload = {
				task_id: payload.task_id,
				task_token: payload.task_token,
				status: payload.status,
				summary: payload.summary,
			};
			if (targetHubId) {
				const connection = await resolveTrustedHubConnection(
					targetHubId,
					undefined,
					signal,
				);
				return new RemoteCommsClient(connection).completeWorkerTask(
					wirePayload,
					signal,
				);
			}
			if (defaultClient) {
				return defaultClient.completeWorkerTask(wirePayload, signal);
			}
			throw new Error(
				"No default Agent Comms Hub configured and task is not bound to a known Hub.",
			);
		},
		...(defaultClient
			? {
					viewerQuery: (
						path: string,
						params?: Record<string, string | undefined>,
						signal?: AbortSignal,
					) => defaultClient.viewerQuery(path, params, signal),
					viewerMutate: (
						method: string,
						path: string,
						body: unknown,
						signal?: AbortSignal,
					) => defaultClient.viewerMutate(method, path, body, signal),
				}
			: {}),
	};
}
