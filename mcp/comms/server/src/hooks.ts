import { createReadStream, existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import {
	BoardStore,
	boardSessionDelivery,
	boardSessionRef,
	type ClaimHubWorkerInboxResult,
	type HubInboxItem,
	type HubWorkerHarness,
	hubBoardSessionId,
	NON_CONTINUABLE_STOP_REASONS,
	NotesStore,
	resolveCommsArchiveEnv,
	resolveCommsClientConnection,
	resolveCommsClientConnectionByHubIdWithBackfill,
	SESSION_REF,
	type StopPeekHubWorkerResult,
	truncateHubReply,
} from "@howaboua/agent-comms-core";
import {
	AgyBindingsError,
	type AgyBindingMutation,
	readAgyConversationBinding,
	recordAgyBindings,
} from "./agy-bindings.ts";
import { RemoteCommsClient } from "./http-client.ts";

export type HookHost = "claude" | "codex" | "antigravity";

const POST_ID =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CODEX_SESSION_START_SOURCES = new Set([
	"startup",
	"resume",
	"fork",
	"clear",
	"compact",
]);
const MAX_HOOK_STDIN_BYTES = 2 * 1024 * 1024;

interface DeliveryPage {
	session_ref: string;
	announcement_pending: boolean;
	results: { message_id: string; thread_id: string }[];
	recent_notes?: string[];
	has_more: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
	return typeof value === "string" && value.length > 0;
}

function nonNegInt(value: unknown): value is number {
	return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isNotice(
	value: unknown,
): value is { message_id: string; thread_id: string } {
	return (
		typeof value === "object" &&
		value !== null &&
		"message_id" in value &&
		typeof value.message_id === "string" &&
		POST_ID.test(value.message_id) &&
		"thread_id" in value &&
		typeof value.thread_id === "string" &&
		POST_ID.test(value.thread_id)
	);
}

function isDelivery(value: unknown): value is DeliveryPage {
	return (
		typeof value === "object" &&
		value !== null &&
		"session_ref" in value &&
		typeof value.session_ref === "string" &&
		SESSION_REF.test(value.session_ref) &&
		"announcement_pending" in value &&
		typeof value.announcement_pending === "boolean" &&
		"has_more" in value &&
		typeof value.has_more === "boolean" &&
		"results" in value &&
		Array.isArray(value.results) &&
		value.results.every(isNotice) &&
		(!("recent_notes" in value) ||
			value.recent_notes === undefined ||
			(Array.isArray(value.recent_notes) &&
				value.recent_notes.every((item) => typeof item === "string")))
	);
}

async function readHookInput(): Promise<unknown> {
	const chunks: Buffer[] = [];
	let bytes = 0;
	for await (const chunk of process.stdin) {
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		bytes += buf.length;
		if (bytes > MAX_HOOK_STDIN_BYTES)
			throw new Error("Hook payload exceeds 2 MiB");
		chunks.push(buf);
	}
	const text = new TextDecoder("utf-8", { fatal: true }).decode(
		Buffer.concat(chunks, bytes),
	);
	return JSON.parse(text);
}

function optionalAgentId(event: Record<string, unknown>): string | undefined {
	const raw = event["agent_id"];
	if (raw === undefined || raw === null) return undefined;
	if (typeof raw !== "string" || !raw) return "";
	return raw;
}

interface HookAction {
	host: HookHost;
	harness: HubWorkerHarness;
	hookEventName?: string;
	sessionId: string;
	rawSessionId: string;
	rootSessionId?: string;
	isSubagent?: boolean;
	deregister?: boolean;
	bindWorkerId?: string;
	bindToken?: string;
	hubId?: string;
	boardId?: string;
	proof?: string;
	stop?: {
		transcriptPath?: string;
		terminationReason?: string;
		continuationActive?: boolean;
		lastAssistantMessage?: string;
	};
}

const ENV_ID_RE = /^[a-zA-Z0-9_.-]{1,128}$/;
const PROOF_RE = /^[0-9a-f]{32,128}$/i;

function hubIdFromEnv(): string | undefined {
	const raw = process.env["AGENT_COMMS_HUB_ID"]?.trim();
	return raw && ENV_ID_RE.test(raw) ? raw : undefined;
}

function proofFromEnv(): string | undefined {
	const raw = process.env["AGENT_COMMS_PROOF"]?.trim();
	return raw && PROOF_RE.test(raw) ? raw : undefined;
}

function parseClaudeHook(event: unknown): HookAction | undefined {
	if (
		typeof event !== "object" ||
		event === null ||
		!("hook_event_name" in event) ||
		!("session_id" in event) ||
		typeof event.session_id !== "string" ||
		!event.session_id
	)
		return undefined;
	const record = event as Record<string, unknown>;
	const hookEventName = record["hook_event_name"];
	if (
		hookEventName !== "SessionStart" &&
		hookEventName !== "SessionEnd" &&
		hookEventName !== "SubagentStart" &&
		hookEventName !== "SubagentStop" &&
		hookEventName !== "UserPromptSubmit" &&
		hookEventName !== "PostToolBatch" &&
		hookEventName !== "Stop"
	)
		return undefined;
	const agentId = optionalAgentId(record);
	if (agentId === "") return undefined;
	if (agentId !== undefined) {
		if (hookEventName === "SessionEnd" || hookEventName === "Stop")
			return undefined;
		return {
			host: "claude",
			harness: "claude",
			hookEventName,
			sessionId: JSON.stringify(["subagent", event.session_id, agentId]),
			rawSessionId: event.session_id,
			isSubagent: true,
			...(hookEventName === "SubagentStop" ? { deregister: true } : {}),
		};
	}
	if (
		hookEventName === "SubagentStart" ||
		hookEventName === "SubagentStop" ||
		hookEventName === "SessionEnd"
	)
		return undefined;
	const hubId = hubIdFromEnv();
	// Only write hook proof on SessionStart so later hooks never overwrite with stale env.
	const proof = hookEventName === "SessionStart" ? proofFromEnv() : undefined;
	return {
		host: "claude",
		harness: "claude",
		hookEventName,
		sessionId: hubBoardSessionId("claude", event.session_id),
		rawSessionId: event.session_id,
		...(hubId ? { hubId } : {}),
		...(proof ? { proof } : {}),
		...(hookEventName === "Stop"
			? {
					stop: {
						...(typeof record["last_assistant_message"] === "string"
							? { lastAssistantMessage: record["last_assistant_message"] }
							: {}),
						...(typeof record["stop_hook_active"] === "boolean"
							? { continuationActive: record["stop_hook_active"] }
							: {}),
					},
				}
			: {}),
	};
}

function parseCodexHook(event: unknown): HookAction | undefined {
	if (
		typeof event !== "object" ||
		event === null ||
		!("hook_event_name" in event) ||
		!("session_id" in event) ||
		typeof event.session_id !== "string" ||
		!event.session_id
	)
		return undefined;
	const record = event as Record<string, unknown>;
	const hookEventName = record["hook_event_name"];
	const rootId = event.session_id;
	if (hookEventName === "SessionStart") {
		if (
			"source" in record &&
			typeof record["source"] === "string" &&
			CODEX_SESSION_START_SOURCES.has(record["source"])
		)
			return {
				host: "codex",
				harness: "codex",
				hookEventName,
				sessionId: hubBoardSessionId("codex", rootId),
				rawSessionId: rootId,
			};
		return undefined;
	}
	const agentId = optionalAgentId(record);
	if (agentId === "") return undefined;
	if (hookEventName === "SubagentStart")
		return agentId
			? {
					host: "codex",
					harness: "codex",
					hookEventName,
					sessionId: JSON.stringify(["subagent", rootId, agentId]),
					rawSessionId: rootId,
					isSubagent: true,
				}
			: undefined;
	if (hookEventName === "SubagentStop")
		return agentId
			? {
					host: "codex",
					harness: "codex",
					hookEventName,
					sessionId: JSON.stringify(["subagent", rootId, agentId]),
					rawSessionId: rootId,
					isSubagent: true,
					deregister: true,
				}
			: undefined;
	if (hookEventName === "UserPromptSubmit" || hookEventName === "PostToolUse")
		return {
			host: "codex",
			harness: "codex",
			hookEventName,
			sessionId: agentId
				? JSON.stringify(["subagent", rootId, agentId])
				: hubBoardSessionId("codex", rootId),
			rawSessionId: rootId,
			...(agentId ? { isSubagent: true } : {}),
		};
	return undefined;
}

const INITIAL_PROFILE_BLOCK_RE =
	/<initial_worker_profile>[\s\S]*?<\/initial_worker_profile>/gi;
const HERDR_COORDINATION_TAG_RE = /<herdr_coordination\b([^>]*)>/gi;
const WORKER_ID_ATTR_RE =
	/\bworker_id="([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/i;
const BIND_TOKEN_ATTR_RE = /\bbind_token="([0-9a-f]{32,128})"/i;
const HUB_ID_ATTR_RE = /\bhub_id="([a-zA-Z0-9_.-]{1,128})"/i;
const BOARD_ID_ATTR_RE = /\bboard_id="([a-zA-Z0-9_.-]{1,128})"/i;
const PROOF_ATTR_RE = /\bproof="([0-9a-f]{32,128})"/i;

interface AgyBindCredentials {
	workerId: string;
	bindToken?: string;
	hubId?: string;
	boardId?: string;
	proof?: string;
}

function extractAgyBindCredentials(
	record: Record<string, unknown>,
): AgyBindCredentials | undefined {
	const input = record["lastUserInput"];
	if (typeof input !== "string" || !input) return undefined;
	// Strip profile prompts and arbitrary task bodies so quoted tags never hijack binding.
	const withoutProfile = input.replace(INITIAL_PROFILE_BLOCK_RE, "");
	const taskStart = withoutProfile.search(/<herdr_agent_task\b/i);
	const stripped =
		taskStart === -1 ? withoutProfile : withoutProfile.slice(0, taskStart);
	let found: AgyBindCredentials | undefined;
	for (const match of stripped.matchAll(HERDR_COORDINATION_TAG_RE)) {
		const attrs = match[1] ?? "";
		const idMatch = WORKER_ID_ATTR_RE.exec(attrs);
		if (!idMatch?.[1]) continue;
		const tokenMatch = BIND_TOKEN_ATTR_RE.exec(attrs);
		const hubMatch = HUB_ID_ATTR_RE.exec(attrs);
		const boardMatch = BOARD_ID_ATTR_RE.exec(attrs);
		const proofMatch = PROOF_ATTR_RE.exec(attrs);
		found = {
			workerId: idMatch[1].toLowerCase(),
			...(tokenMatch?.[1] ? { bindToken: tokenMatch[1].toLowerCase() } : {}),
			...(hubMatch?.[1] ? { hubId: hubMatch[1] } : {}),
			...(boardMatch?.[1] ? { boardId: boardMatch[1] } : {}),
			...(proofMatch?.[1] ? { proof: proofMatch[1].toLowerCase() } : {}),
		};
	}
	return found;
}

function parseAntigravityHook(event: unknown): HookAction | undefined {
	if (
		typeof event !== "object" ||
		event === null ||
		!("conversationId" in event) ||
		typeof event.conversationId !== "string" ||
		!event.conversationId
	)
		return undefined;
	const record = event as Record<string, unknown>;
	const hookEventName =
		typeof record["hookEventName"] === "string" && record["hookEventName"]
			? record["hookEventName"]
			: undefined;
	const conversationId = event.conversationId.toLowerCase();
	const rootConversationId =
		typeof record["rootConversationId"] === "string" &&
		record["rootConversationId"]
			? record["rootConversationId"].toLowerCase()
			: undefined;
	const isSubagent =
		rootConversationId !== undefined && rootConversationId !== conversationId;
	const bindCreds =
		!isSubagent && hookEventName === "PreInvocation"
			? extractAgyBindCredentials(record)
			: undefined;
	return {
		host: "antigravity",
		harness: "agy",
		...(hookEventName ? { hookEventName } : {}),
		sessionId: conversationId,
		rawSessionId: conversationId,
		...(rootConversationId ? { rootSessionId: rootConversationId } : {}),
		...(isSubagent ? { isSubagent: true } : {}),
		...(bindCreds ? { bindWorkerId: bindCreds.workerId } : {}),
		...(bindCreds?.bindToken ? { bindToken: bindCreds.bindToken } : {}),
		...(bindCreds?.hubId ? { hubId: bindCreds.hubId } : {}),
		...(bindCreds?.boardId ? { boardId: bindCreds.boardId } : {}),
		...(bindCreds?.proof ? { proof: bindCreds.proof } : {}),
		...(hookEventName === "Stop"
			? {
					stop: {
						...(nonEmptyString(record["transcriptPath"])
							? { transcriptPath: record["transcriptPath"] }
							: {}),
						...(nonEmptyString(record["terminationReason"])
							? { terminationReason: record["terminationReason"] }
							: {}),
						...(typeof record["continuationActive"] === "boolean"
							? { continuationActive: record["continuationActive"] }
							: {}),
					},
				}
			: {}),
	};
}

function isFinalPlannerStep(step: unknown): step is Record<string, unknown> {
	return (
		isRecord(step) &&
		step["type"] === "PLANNER_RESPONSE" &&
		step["source"] === "MODEL" &&
		step["status"] === "DONE" &&
		!(Array.isArray(step["tool_calls"]) && step["tool_calls"].length > 0)
	);
}

function isTruncatedStep(step: Record<string, unknown>): boolean {
	const fields = step["truncated_fields"];
	if (fields === undefined) return false;
	return !Array.isArray(fields) || fields.includes("content");
}

async function forEachTranscriptStep(
	filePath: string,
	fn: (step: Record<string, unknown>) => void,
): Promise<void> {
	const lines = createInterface({
		input: createReadStream(filePath),
		crlfDelay: Infinity,
	});
	for await (const line of lines) {
		if (!line.trim()) continue;
		const parsed: unknown = JSON.parse(line);
		if (isRecord(parsed)) fn(parsed);
	}
}

async function extractAgyStopReply(
	stop: NonNullable<HookAction["stop"]>,
): Promise<string | undefined> {
	if (
		stop.terminationReason &&
		NON_CONTINUABLE_STOP_REASONS.has(stop.terminationReason)
	)
		return undefined;
	if (!stop.transcriptPath) return undefined;
	try {
		let candidate: Record<string, unknown> | undefined;
		await forEachTranscriptStep(stop.transcriptPath, (step) => {
			if (step["type"] === "USER_INPUT" || step["type"] === "ERROR_MESSAGE")
				candidate = undefined;
			else if (step["type"] === "PLANNER_RESPONSE")
				candidate = isFinalPlannerStep(step) ? step : undefined;
		});
		if (!candidate) return undefined;
		if (!isTruncatedStep(candidate) && typeof candidate["content"] === "string")
			return candidate["content"];
		if (
			basename(stop.transcriptPath) !== "transcript.jsonl" ||
			!nonNegInt(candidate["step_index"])
		)
			return undefined;
		let matched: Record<string, unknown> | undefined;
		let count = 0;
		let superseded = false;
		const stepIndex = candidate["step_index"];
		await forEachTranscriptStep(
			join(dirname(stop.transcriptPath), "transcript_full.jsonl"),
			(step) => {
				if (step["step_index"] === stepIndex) {
					count += 1;
					matched = step;
				} else if (
					nonNegInt(step["step_index"]) &&
					step["step_index"] > stepIndex &&
					(step["type"] === "USER_INPUT" ||
						step["type"] === "ERROR_MESSAGE" ||
						step["type"] === "PLANNER_RESPONSE")
				)
					superseded = true;
			},
		);
		if (
			superseded ||
			count !== 1 ||
			!matched ||
			!isFinalPlannerStep(matched) ||
			isTruncatedStep(matched) ||
			typeof matched["content"] !== "string" ||
			(candidate["created_at"] !== undefined &&
				matched["created_at"] !== undefined &&
				candidate["created_at"] !== matched["created_at"])
		)
			return undefined;
		return matched["content"];
	} catch {
		return undefined;
	}
}

function workerIdFromEnv(): string | undefined {
	const raw = process.env["AGENT_COMMS_WORKER_ID"]?.trim();
	return raw && POST_ID.test(raw) ? raw : undefined;
}

interface HookBackend {
	remote?: RemoteCommsClient;
	archivePath?: string;
	hubId?: string;
	boardId?: string;
	boundConversation?: boolean;
	cachedSessionRef?: string;
	missingHubId?: string;
}

async function resolveHookBackend(
	action: HookAction,
): Promise<HookBackend | undefined> {
	const agyBindingKey =
		action.harness === "agy"
			? action.isSubagent && action.rootSessionId
				? action.rootSessionId
				: action.rawSessionId
			: undefined;
	const existingBinding = agyBindingKey
		? readAgyConversationBinding(agyBindingKey)
		: undefined;
	if (
		existingBinding &&
		action.hubId &&
		existingBinding.hubId !== action.hubId
	) {
		throw new Error(
			`AGY conversation is already bound to hub ${existingBinding.hubId}; refusing rebind to ${action.hubId}.`,
		);
	}
	const targetHubId = action.hubId ?? existingBinding?.hubId;
	const targetBoardId = action.boardId ?? existingBinding?.boardId;
	if (targetHubId) {
		// Target-local lookup by hubId never falls back to default client.json, URL, or archive.
		const connection =
			resolveCommsClientConnection({ hubId: targetHubId }) ??
			(await resolveCommsClientConnectionByHubIdWithBackfill(targetHubId, {
				timeoutMs: 2_500,
			}));
		if (!connection) return { missingHubId: targetHubId };
		return {
			remote: new RemoteCommsClient(connection),
			hubId: targetHubId,
			...((targetBoardId ?? connection.boardId)
				? { boardId: targetBoardId ?? connection.boardId }
				: {}),
			...(existingBinding ? { boundConversation: true } : {}),
			...(!action.isSubagent && existingBinding?.sessionRef
				? { cachedSessionRef: existingBinding.sessionRef }
				: {}),
		};
	}
	const connection = resolveCommsClientConnection();
	if (connection) {
		return {
			remote: new RemoteCommsClient(connection),
			...(connection.hubId ? { hubId: connection.hubId } : {}),
			...((action.boardId ?? connection.boardId)
				? { boardId: action.boardId ?? connection.boardId }
				: {}),
		};
	}
	const archivePath = resolveCommsArchiveEnv();
	if (!archivePath) return undefined;
	const boardId =
		action.boardId ?? (process.env["AGENT_COMMS_BOARD_ID"] || undefined);
	return {
		archivePath,
		...(boardId ? { boardId } : {}),
	};
}

function withLocalStore<T>(
	archivePath: string,
	write: boolean,
	fn: (store: BoardStore) => T,
): T {
	const store = new BoardStore(archivePath, write);
	try {
		return fn(store);
	} finally {
		store.close();
	}
}

interface BindHookResult {
	bound: boolean;
	boardId?: string;
	sessionRef?: string;
}

async function bindHubWorkerIfApplicable(
	backend: HookBackend,
	action: HookAction,
	signal: AbortSignal,
): Promise<BindHookResult> {
	if (action.isSubagent) return { bound: false };
	// Never trust env worker ID for AGY: shared `agy server` daemons inherit one env across all TUIs.
	const workerId =
		action.harness === "agy" ? action.bindWorkerId : workerIdFromEnv();
	const payload = {
		...(workerId ? { worker_id: workerId } : {}),
		...(action.harness === "agy" && action.bindToken
			? { bind_token: action.bindToken }
			: {}),
		harness: action.harness,
		harness_session_id: action.rawSessionId,
	};
	if (backend.remote) {
		try {
			const res = await backend.remote.bindWorker(payload, signal);
			return {
				bound: res.found && Boolean(res.worker),
				...(res.worker?.board_id ? { boardId: res.worker.board_id } : {}),
				...(res.worker?.board_session_ref
					? { sessionRef: res.worker.board_session_ref }
					: {}),
			};
		} catch {
			return { bound: false };
		}
	}
	if (!backend.archivePath || !existsSync(backend.archivePath))
		return { bound: false };
	try {
		const probe = withLocalStore(backend.archivePath, false, (store) =>
			store.peekHubWorkerBind(payload),
		);
		if (!probe.found) return { bound: false };
		if (!probe.needsWrite)
			return {
				bound: Boolean(probe.worker),
				...(probe.worker?.board_id ? { boardId: probe.worker.board_id } : {}),
				...(probe.worker?.board_session_ref
					? { sessionRef: probe.worker.board_session_ref }
					: {}),
			};
		const res = withLocalStore(backend.archivePath, true, (store) =>
			store.bindHubWorker(payload),
		);
		return {
			bound: res.found && Boolean(res.worker),
			...(res.worker?.board_id ? { boardId: res.worker.board_id } : {}),
			...(res.worker?.board_session_ref
				? { sessionRef: res.worker.board_session_ref }
				: {}),
		};
	} catch {
		return { bound: false };
	}
}

async function claimHubWorkerInbox(
	backend: HookBackend,
	action: HookAction,
	signal: AbortSignal,
): Promise<ClaimHubWorkerInboxResult | undefined> {
	if (action.isSubagent) return undefined;
	// Route by harness_session_id (conversationId / session_id) first so concurrent
	// workers sharing an AGY daemon never collide on daemon-inherited env vars.
	const bySession = {
		harness: action.harness,
		harness_session_id: action.rawSessionId,
	};
	const envWorkerId = action.harness === "agy" ? undefined : workerIdFromEnv();
	const byEnv = envWorkerId
		? {
				worker_id: envWorkerId,
				harness: action.harness,
				harness_session_id: action.rawSessionId,
			}
		: undefined;
	if (backend.remote) {
		try {
			const first = await backend.remote.claimWorkerInbox(bySession, signal);
			if (first.found || !byEnv) return first;
			return await backend.remote.claimWorkerInbox(byEnv, signal);
		} catch {
			// Older Comms servers without /api/hub/* must still serve Board/Notes hooks.
			return undefined;
		}
	}
	if (!backend.archivePath || !existsSync(backend.archivePath))
		return undefined;
	const fast = withLocalStore(backend.archivePath, false, (store) => {
		const sessionResult = store.peekHubWorkerClaimEmpty(bySession);
		if (sessionResult === undefined) return { target: bySession };
		if (sessionResult.found || !byEnv) return { result: sessionResult };
		const envResult = store.peekHubWorkerClaimEmpty(byEnv);
		return envResult === undefined ? { target: byEnv } : { result: envResult };
	});
	if ("result" in fast) {
		return fast.result.found ? fast.result : undefined;
	}
	return withLocalStore(backend.archivePath, true, (store) =>
		store.claimHubWorkerInbox(fast.target),
	);
}

async function stopPeekHubWorker(
	backend: HookBackend,
	action: HookAction,
	signal: AbortSignal,
): Promise<StopPeekHubWorkerResult | undefined> {
	if (action.isSubagent || !action.stop) return undefined;
	const latestReply =
		action.harness === "agy"
			? await extractAgyStopReply(action.stop)
			: action.stop.lastAssistantMessage;
	const boundedReply =
		latestReply !== undefined && latestReply.length > 0
			? truncateHubReply(latestReply)
			: undefined;
	const base = {
		harness: action.harness,
		harness_session_id: action.rawSessionId,
		...(boundedReply !== undefined ? { latest_reply: boundedReply } : {}),
		...(action.stop.terminationReason !== undefined
			? { termination_reason: action.stop.terminationReason }
			: {}),
		...(action.stop.continuationActive !== undefined
			? { continuation_active: action.stop.continuationActive }
			: {}),
	};
	const envWorkerId = action.harness === "agy" ? undefined : workerIdFromEnv();
	if (backend.remote) {
		try {
			const first = await backend.remote.stopPeekWorker(base, signal);
			if (first.found || !envWorkerId) return first;
			return await backend.remote.stopPeekWorker(
				{ ...base, worker_id: envWorkerId },
				signal,
			);
		} catch {
			return undefined;
		}
	}
	if (!backend.archivePath || !existsSync(backend.archivePath))
		return undefined;
	const matched = withLocalStore(backend.archivePath, false, (store) => {
		if (store.hasHubStopTarget(base)) return base;
		if (
			envWorkerId &&
			store.hasHubStopTarget({ ...base, worker_id: envWorkerId })
		)
			return { ...base, worker_id: envWorkerId };
		return undefined;
	});
	if (!matched) return undefined;
	return withLocalStore(backend.archivePath, true, (store) =>
		store.stopPeekHubWorker(matched),
	);
}

async function callSessionDelivery(
	backend: HookBackend,
	action: HookAction,
	signal: AbortSignal,
	boardIdOverride?: string,
): Promise<unknown> {
	const boardId = boardIdOverride ?? backend.boardId;
	const includeNotes = action.hookEventName === "SessionStart";
	const deliveryBody = {
		host: action.host,
		session_id: action.sessionId,
		...(backend.hubId ? { hub_id: backend.hubId } : {}),
		...(action.deregister
			? { deregister: true }
			: {
					claim: true,
					...(includeNotes ? { include_notes: true } : {}),
					...(action.proof ? { proof: action.proof } : {}),
				}),
	};
	let result: unknown;
	if (backend.remote) {
		result = await backend.remote.sessionDelivery(
			{ ...(boardId ? { board_id: boardId } : {}), ...deliveryBody },
			signal,
		);
	} else {
		if (!backend.archivePath || !boardId) return undefined;
		const localResult = boardSessionDelivery(
			backend.archivePath,
			boardId,
			deliveryBody,
		);
		if (
			!includeNotes ||
			action.deregister ||
			!("session_ref" in localResult) ||
			typeof localResult.session_ref !== "string"
		) {
			result = localResult;
		} else {
			const notesArchive =
				process.env["AGENT_COMMS_NOTES"]?.trim() ||
				join(dirname(backend.archivePath), "notes.sqlite");
			const store = new NotesStore(notesArchive, false);
			try {
				result = {
					...localResult,
					recent_notes: store
						.recentNotes(localResult.session_ref, 5)
						.map((note) => note.path),
				};
			} finally {
				store.close();
			}
		}
	}
	if (result && typeof result === "object" && !Array.isArray(result)) {
		const record = result as Record<string, unknown>;
		if (backend.hubId && record["hub_id"] !== backend.hubId) {
			throw new Error(
				"Agent Comms Hub ID mismatch in session delivery response",
			);
		}
		if (
			boardId &&
			(action.proof || record["board_id"] !== undefined) &&
			record["board_id"] !== boardId
		) {
			throw new Error(
				"Agent Comms Board ID mismatch in session delivery response",
			);
		}
	}
	return result;
}

function escapeXmlAttr(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll('"', "&quot;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;");
}

function escapeXmlText(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;");
}

const RESERVED_INBOX_ATTRS = new Set([
	"kind",
	"seq",
	"task_id",
	"task_token",
	"hub_id",
]);

function formatInboxItem(item: HubInboxItem, hubId?: string): string {
	const attrs: string[] = [
		`kind="${escapeXmlAttr(item.kind)}"`,
		`seq="${item.seq}"`,
	];
	for (const [k, v] of Object.entries(item.sender)) {
		if (/^[a-zA-Z0-9_-]+$/.test(k) && !RESERVED_INBOX_ATTRS.has(k))
			attrs.push(`${k}="${escapeXmlAttr(v)}"`);
	}
	if (item.task_id) attrs.push(`task_id="${escapeXmlAttr(item.task_id)}"`);
	if (item.task_token)
		attrs.push(`task_token="${escapeXmlAttr(item.task_token)}"`);
	if (item.kind === "task" && hubId)
		attrs.push(`hub_id="${escapeXmlAttr(hubId)}"`);
	return `<agent_comms_update ${attrs.join(" ")}>\n${escapeXmlText(item.body)}\n</agent_comms_update>`;
}

function formatHookContext(
	delivery: DeliveryPage | undefined,
	claimed: ClaimHubWorkerInboxResult | undefined,
	hubId?: string,
): string | undefined {
	const sections: string[] = [];
	if (delivery) {
		const {
			session_ref: sessionRef,
			announcement_pending,
			results,
			recent_notes,
			has_more,
		} = delivery;
		if (announcement_pending)
			sections.push(
				`Comms session: "${sessionRef}". Pass {"session":"${sessionRef}"} on board and notes calls.`,
			);
		if (recent_notes?.length)
			sections.push(`Saved notes: ${recent_notes.join(", ")}`);
		if (results.length) {
			const threads = [...new Set(results.map(({ thread_id }) => thread_id))];
			sections.push(
				`Unread board updates → read relevant: ${threads.map((t) => `board({action:"read",thread:${JSON.stringify(t)}})`).join(", ")}${has_more ? " (+more queued)" : ""}`,
			);
		}
	}
	if (claimed?.found && claimed.items.length > 0) {
		for (const item of claimed.items)
			sections.push(formatInboxItem(item, hubId));
		if (claimed.has_more)
			sections.push("Additional worker updates are queued in Agent Comms.");
	}
	return sections.length ? sections.join("\n\n") : undefined;
}

export async function runCommsHook(host: HookHost): Promise<void> {
	let payload: unknown;
	try {
		payload = await readHookInput();
	} catch {
		if (host === "antigravity") console.log(JSON.stringify({}));
		else
			console.log(
				JSON.stringify({
					systemMessage: "Agent Comms: invalid hook input.",
				}),
			);
		return;
	}
	const action =
		host === "claude"
			? parseClaudeHook(payload)
			: host === "codex"
				? parseCodexHook(payload)
				: parseAntigravityHook(payload);
	if (!action) {
		if (host === "antigravity") console.log(JSON.stringify({}));
		return;
	}

	const hookDeadline = Date.now() + 4_500;
	try {
		const backend = await resolveHookBackend(action);
		if (!backend || backend.missingHubId) {
			const missingHubId = backend?.missingHubId ?? action.hubId;
			if (missingHubId) {
				const message = `Agent Comms: no target-local route configured for hub ${missingHubId}.`;
				if (host === "antigravity") {
					console.error(message);
					console.log(JSON.stringify({}));
				} else {
					console.log(JSON.stringify({ systemMessage: message }));
				}
				return;
			}
			if (host === "antigravity") console.log(JSON.stringify({}));
			return;
		}
		const hookSignal = AbortSignal.timeout(
			Math.max(500, Math.min(4_000, hookDeadline - Date.now())),
		);
		const matchesDefaultHub = (hubId: string | undefined): boolean => {
			if (!hubId) return false;
			const def = resolveCommsClientConnection();
			if (!def) return false;
			return (
				def.hubId === hubId ||
				(backend.remote !== undefined && def.url === backend.remote.url)
			);
		};
		if (action.hookEventName === "Stop") {
			const peek = await stopPeekHubWorker(backend, action, hookSignal);
			if (host === "antigravity" && peek?.found && peek.should_continue) {
				console.log(
					JSON.stringify({
						decision: "continue",
						reason: peek.reason ?? "Pending Agent Comms updates.",
					}),
				);
				return;
			}
			console.log(JSON.stringify({}));
			return;
		}

		let bindResult: BindHookResult = { bound: false };
		if (
			action.hookEventName === "SessionStart" ||
			(action.harness === "agy" &&
				action.hookEventName === "PreInvocation" &&
				action.bindWorkerId !== undefined)
		) {
			bindResult = await bindHubWorkerIfApplicable(backend, action, hookSignal);
			if (
				action.harness === "agy" &&
				!action.isSubagent &&
				action.bindWorkerId !== undefined &&
				action.hubId &&
				!bindResult.bound
			) {
				throw new Error(
					`AGY worker bind failed on hub ${backend.hubId ?? action.hubId}.`,
				);
			}
			if (
				action.boardId &&
				bindResult.bound &&
				bindResult.boardId !== action.boardId
			) {
				throw new Error("Agent Comms worker board mismatch");
			}
			if (
				action.harness === "agy" &&
				!action.isSubagent &&
				backend.hubId &&
				bindResult.bound
			) {
				const effectiveBindBoard =
					bindResult.boardId ?? action.boardId ?? backend.boardId;
				// Commit conversation ownership before claiming inbox items so a racing
				// cross-hub rebind fails closed prior to consuming any one-time tokens.
				try {
					recordAgyBindings({
						conversation: {
							id: action.rawSessionId,
							hubId: backend.hubId,
							...(effectiveBindBoard ? { boardId: effectiveBindBoard } : {}),
							...(bindResult.sessionRef
								? { sessionRef: bindResult.sessionRef }
								: {}),
						},
					});
				} catch (error) {
					const defaultMatchesReadOnly =
						error instanceof AgyBindingsError &&
						error.kind === "readonly" &&
						matchesDefaultHub(backend.hubId);
					if (!defaultMatchesReadOnly) throw error;
					console.error(
						`Agent Comms: failed to persist AGY route cache: ${error.message}`,
					);
				}
			}
		}

		const claimed = action.deregister
			? undefined
			: await claimHubWorkerInbox(backend, action, hookSignal);
		const boundWorkerBoardId = bindResult.boardId ?? claimed?.board_id;
		if (
			action.boardId &&
			boundWorkerBoardId &&
			boundWorkerBoardId !== action.boardId
		) {
			throw new Error("Agent Comms worker board mismatch");
		}
		const boardId = boundWorkerBoardId ?? action.boardId ?? backend.boardId;

		let prePersistedSessionRef: string | undefined =
			!action.isSubagent && bindResult.bound && bindResult.sessionRef
				? bindResult.sessionRef
				: backend.cachedSessionRef;
		// Persist deterministic subagent session route BEFORE callSessionDelivery claims
		// the one-time announcement so the child never loses its announcement on cache failure.
		if (
			action.harness === "agy" &&
			action.isSubagent &&
			!action.deregister &&
			backend.hubId &&
			backend.boundConversation &&
			boardId
		) {
			const predictedRef = boardSessionRef(
				boardId,
				action.host,
				action.sessionId,
			);
			const preRemainingMs = hookDeadline - Date.now();
			if (preRemainingMs >= 150) {
				try {
					recordAgyBindings(
						{
							session: {
								ref: predictedRef,
								hubId: backend.hubId,
								boardId,
							},
						},
						{ busyTimeoutMs: Math.min(500, preRemainingMs - 50) },
					);
					prePersistedSessionRef = predictedRef;
				} catch (error) {
					if (!matchesDefaultHub(backend.hubId)) throw error;
					console.error(
						`Agent Comms: failed to persist AGY subagent route cache: ${error instanceof Error ? error.message : String(error)}`,
					);
				}
			} else if (!matchesDefaultHub(backend.hubId)) {
				throw new Error(
					"Skipped AGY subagent session claim due to hook time budget.",
				);
			}
		}

		let delivery: DeliveryPage | undefined;
		if (boardId || backend.remote) {
			try {
				const response = await callSessionDelivery(
					backend,
					action,
					hookSignal,
					boardId,
				);
				if (response && !action.deregister) {
					if (!isDelivery(response))
						throw new Error(
							"Agent Comms returned invalid session delivery data.",
						);
					delivery = response;
				}
			} catch (error) {
				// Board-independent direct workers must still receive worker inbox updates
				// even when no default board is configured on the server; never swallow proof errors.
				if (action.proof || !claimed?.found) throw error;
			}
		}

		// Coalesce post-claim AGY cache updates into one best-effort bounded transaction
		// so a cache write/lock failure never drops already-claimed inbox items or task_tokens.
		if (
			action.harness === "agy" &&
			backend.hubId &&
			(bindResult.bound || backend.boundConversation)
		) {
			const postMutation: AgyBindingMutation = {};
			if (action.isSubagent) {
				if (
					delivery?.session_ref &&
					delivery.session_ref !== prePersistedSessionRef
				) {
					postMutation.session = {
						ref: delivery.session_ref,
						hubId: backend.hubId,
						...(boardId ? { boardId } : {}),
					};
				}
			} else {
				const sessionRef = delivery?.session_ref ?? claimed?.board_session_ref;
				if (sessionRef) {
					postMutation.conversation = {
						id: action.rawSessionId,
						hubId: backend.hubId,
						...(boardId ? { boardId } : {}),
						sessionRef,
					};
				}
				const claimedTasks = (claimed?.found ? claimed.items : [])
					.filter((item): item is HubInboxItem & { task_id: string } =>
						Boolean(item.task_id),
					)
					.map((item) => ({ id: item.task_id, hubId: backend.hubId! }));
				if (claimedTasks.length > 0) postMutation.tasks = claimedTasks;
			}
			const hasPostMutation = Boolean(
				postMutation.conversation ||
				postMutation.session ||
				postMutation.tasks?.length,
			);
			let persisted = !hasPostMutation;
			if (hasPostMutation) {
				const remainingMs = hookDeadline - Date.now();
				if (remainingMs >= 100) {
					try {
						recordAgyBindings(postMutation, {
							busyTimeoutMs: Math.min(500, remainingMs - 50),
						});
						persisted = true;
					} catch (error) {
						console.error(
							`Agent Comms: failed to persist AGY route cache: ${error instanceof Error ? error.message : String(error)}`,
						);
					}
				} else {
					console.error(
						"Agent Comms: skipped AGY route cache persistence due to hook time budget.",
					);
				}
			}
			// Never announce an uncached session on a non-default Hub, since MCP
			// would otherwise route its calls (especially notes) to the default Hub.
			const sessionAlreadyCached =
				delivery?.session_ref !== undefined &&
				delivery.session_ref === prePersistedSessionRef;
			if (
				!persisted &&
				delivery?.session_ref &&
				!sessionAlreadyCached &&
				!matchesDefaultHub(backend.hubId)
			) {
				delivery = undefined;
			}
		}

		if (action.deregister) {
			if (host === "antigravity") console.log(JSON.stringify({}));
			return;
		}

		const context = formatHookContext(delivery, claimed, backend.hubId);
		if (!context) {
			if (host === "antigravity") console.log(JSON.stringify({}));
			return;
		}
		if (host === "antigravity") {
			console.log(
				JSON.stringify({
					injectSteps: [{ systemMessage: { systemMessage: context } }],
				}),
			);
			return;
		}
		console.log(
			JSON.stringify({
				hookSpecificOutput: {
					hookEventName: action.hookEventName,
					additionalContext:
						context.length > 10_000
							? "If this is a preview, read the complete saved hook output before starting the task.\n" +
								context
							: context,
				},
			}),
		);
	} catch (error) {
		const message =
			error instanceof Error ? error.message : "Comms delivery failed.";
		if (host === "antigravity") {
			console.error(`Agent Comms: ${message}`);
			console.log(JSON.stringify({}));
		} else {
			console.log(JSON.stringify({ systemMessage: `Agent Comms: ${message}` }));
		}
	}
}
