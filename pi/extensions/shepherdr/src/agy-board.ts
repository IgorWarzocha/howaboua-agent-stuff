import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { ProcessIdentity } from "./backend.js";
import type { AgentBoard } from "./board/host.js";

export type ExternalHarness = "agy" | "claude";
export type ExternalBackend = "core" | "rex";

type ExternalTaskState = "active" | "done" | "blocked" | "exited";

export interface ExternalTaskRecord {
	taskId: string;
	state: ExternalTaskState;
	delivery?: "queued" | "wake_sent";
	summary?: string;
	hubEventSeq?: number;
	hubKey?: string;
}

export interface ExternalAssignment {
	name: string;
	harness: ExternalHarness;
	thread?: string;
	workerId?: string;
	hubMode?: "http" | "local";
	hubId?: string;
	hubUrl?: string;
	hubArchivePath?: string;
	boardId?: string;
	boardSessionRef?: string;
	direct?: true;
	watched?: boolean;
	task?: ExternalTaskRecord;
	pid?: number;
	createdMs?: number;
}

export type ExternalProcessIdentity = ProcessIdentity;

const ENTRY = "shepherdr-external-assignment";
const LEGACY_ENTRY = "shepherdr-agy-assignment";
const WATCH_ENTRY = "shepherdr-external-watch";
const TASK_ENTRY = "shepherdr-external-task";
const TASK_STATES = new Set<ExternalTaskState>([
	"active",
	"done",
	"blocked",
	"exited",
]);

function isExternalHarness(value: unknown): value is ExternalHarness {
	return value === "agy" || value === "claude";
}

function assignmentInstructions(
	name: string,
	parent: string,
	harness: ExternalHarness,
	thread: string | undefined,
) {
	const taskCompleteLines = [
		harness === "claude"
			? 'For delegated tasks (<agent_comms_update kind="task" task_id="..." task_token="..." hub_id="...">), settle explicitly with mcp__agent_comms__task_complete(task_id, task_token, status, summary, hub_id?).'
			: 'For delegated tasks (<agent_comms_update kind="task" task_id="..." task_token="..." hub_id="...">), settle explicitly with call_mcp_tool ServerName "agent-comms_agent_comms" ToolName "task_complete" (task_id, task_token, status, summary, hub_id?).',
		"If the MCP tool is unavailable, use CLI: agent-comms task complete --task <task_id> --task-token <task_token> [--hub-id <hub_id>] --status done --summary <text> (use blocked if blocked, or --stdin). Stop does NOT settle delegated tasks.",
	];
	if (thread === undefined) {
		return [
			"You are " + name + ". Your parent is /" + parent + ".",
			"No shared Board thread is assigned for this run.",
			...taskCompleteLines,
			"Report the final result or any blocker in this terminal. Start your final reply with [result] and any blocker reply with [blocked].",
		].join("\n");
	}
	const tool =
		harness === "claude"
			? "Use native MCP tools mcp__agent_comms__board and mcp__agent_comms__notes."
			: 'Use call_mcp_tool with ServerName "agent-comms_agent_comms" and ToolName "board" or "notes". These are tools, not MCP resources.';
	return [
		"You are " + name + ". Your parent is /" + parent + ".",
		tool,
		"Use the explicit Agent Comms session reference provided by your stock agent-comms hook.",
		"Shared discussion: Board thread " +
			thread +
			". Use it for peer coordination and read it when relevant. Do not close it.",
		...taskCompleteLines,
		"End your turn with the result or blocker in your final answer. No separate completion post is needed unless coordinating on the thread.",
	].join("\n");
}

export function bootstrapInstructions(params: {
	name: string;
	parent: string;
	harness: ExternalHarness;
	thread: string;
	mcpProof: string;
}): string {
	const tool =
		params.harness === "claude"
			? "mcp__agent_comms__board"
			: 'call_mcp_tool ServerName="agent-comms_agent_comms" ToolName="board"';
	return [
		"You are " + params.name + ". Your parent is /" + params.parent + ".",
		"Bootstrap verification only. The full assignment is withheld until both hook and MCP Board proof succeed.",
		"Use the explicit Agent Comms session reference from your stock agent-comms hook.",
		"Call " +
			tool +
			' with action:"reply", thread:' +
			JSON.stringify(params.thread) +
			", session:<your hook session ref>, and text:" +
			JSON.stringify("Ready. Proof: " + params.mcpProof) +
			".",
		"Do not close the thread. Wait for your full assignment to arrive via Agent Comms inbox.",
	].join("\n");
}

export interface ExternalHubRecordMeta {
	hubMode: "http" | "local";
	hubId?: string;
	hubUrl?: string;
	hubArchivePath?: string;
	boardId?: string;
	boardSessionRef?: string;
}

export async function prepareExternalAssignment(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	board: AgentBoard,
	name: string,
	harness: ExternalHarness,
	backend: ExternalBackend,
	machine: string,
	requested?: string,
): Promise<{
	thread: string | undefined;
	instructions: string;
	isCurrent(): boolean;
	record(
		terminal: string,
		workerId: string | undefined,
		identity?: ExternalProcessIdentity,
		hubMeta?: ExternalHubRecordMeta,
	): boolean;
}> {
	const parent = ctx.sessionManager.getSessionId();
	const anchor = ctx.sessionManager.getLeafId();
	const isCurrent = () =>
		parent === ctx.sessionManager.getSessionId() &&
		(!anchor ||
			ctx.sessionManager.getBranch().some((entry) => entry.id === anchor));
	const server = board.serverEnabled(ctx);
	if (requested !== undefined && !server)
		throw new Error("External Board threads require server Board mode");
	let thread: string | undefined;
	if (server) {
		const label = harness === "agy" ? "AGY" : "Claude";
		const result = await board.execute(
			ctx,
			requested !== undefined
				? {
						action: "reply",
						thread: requested,
						text: `Assigning ${label} worker ${name}.`,
					}
				: {
						action: "post",
						channel: "shepherdr",
						text: `Assigning ${label} worker ${name}.`,
					},
			crypto.randomUUID(),
		);
		if (
			!result ||
			typeof result !== "object" ||
			!("thread_id" in result) ||
			typeof result.thread_id !== "string"
		)
			throw new Error("Board did not return the assignment thread");
		thread = result.thread_id;
	}
	return {
		thread,
		instructions: assignmentInstructions(name, parent, harness, thread),
		isCurrent,
		record(
			terminal: string,
			workerId: string | undefined,
			identity?: ExternalProcessIdentity,
			hubMeta?: ExternalHubRecordMeta,
		) {
			if (!isCurrent()) return false;
			pi.appendEntry(ENTRY, {
				parent,
				...(workerId !== undefined ? { workerId, direct: true } : {}),
				terminal,
				name,
				harness,
				backend,
				machine,
				...(hubMeta
					? {
							hubMode: hubMeta.hubMode,
							...(hubMeta.hubId ? { hubId: hubMeta.hubId } : {}),
							...(hubMeta.hubUrl ? { hubUrl: hubMeta.hubUrl } : {}),
							...(hubMeta.hubArchivePath
								? { hubArchivePath: hubMeta.hubArchivePath }
								: {}),
							...(hubMeta.boardId ? { boardId: hubMeta.boardId } : {}),
							...(hubMeta.boardSessionRef
								? { boardSessionRef: hubMeta.boardSessionRef }
								: {}),
						}
					: {}),
				...(identity
					? {
							pid: identity.pid,
							...(identity.createdMs !== undefined
								? { createdMs: identity.createdMs }
								: {}),
						}
					: {}),
				...(thread !== undefined ? { thread } : {}),
			});
			return true;
		},
	};
}

export function setExternalWatch(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	backend: ExternalBackend,
	machine: string,
	workerId: string,
	enabled: boolean,
) {
	pi.appendEntry(WATCH_ENTRY, {
		parent: ctx.sessionManager.getSessionId(),
		backend,
		machine,
		workerId,
		enabled,
	});
}

export function appendExternalTaskEvent(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	backend: ExternalBackend,
	machine: string,
	workerId: string,
	record: ExternalTaskRecord,
) {
	pi.appendEntry(TASK_ENTRY, {
		parent: ctx.sessionManager.getSessionId(),
		backend,
		machine,
		workerId,
		taskId: record.taskId,
		state: record.state,
		...(record.delivery !== undefined ? { delivery: record.delivery } : {}),
		...(record.summary !== undefined ? { summary: record.summary } : {}),
		...(record.hubEventSeq !== undefined
			? { hubEventSeq: record.hubEventSeq }
			: {}),
		...(record.hubKey !== undefined ? { hubKey: record.hubKey } : {}),
	});
}

function readRecordWorkerId(
	record: Record<string, unknown>,
): string | undefined {
	const raw = record["workerId"] ?? record["stopId"];
	return typeof raw === "string" && /^[0-9a-f-]{36}$/.test(raw)
		? raw
		: undefined;
}

export function externalTasks(
	ctx: ExtensionContext,
	backend: ExternalBackend,
	machine: string,
): Map<string, ExternalTaskRecord> {
	const parent = ctx.sessionManager.getSessionId();
	const tasks = new Map<string, ExternalTaskRecord>();
	for (const entry of ctx.sessionManager.getBranch()) {
		if (entry.type !== "custom" || entry.customType !== TASK_ENTRY) continue;
		const data: unknown = entry.data;
		if (!data || typeof data !== "object") continue;
		const record = data as Record<string, unknown>;
		if (
			record["parent"] !== parent ||
			record["backend"] !== backend ||
			record["machine"] !== machine
		)
			continue;
		const workerId = readRecordWorkerId(record);
		const taskId = record["taskId"];
		const state = record["state"];
		if (
			!workerId ||
			typeof taskId !== "string" ||
			!/^[0-9a-f-]{36}$/.test(taskId) ||
			typeof state !== "string" ||
			!TASK_STATES.has(state as ExternalTaskState)
		)
			continue;
		const delivery = record["delivery"];
		const summary = record["summary"];
		const hubEventSeq = record["hubEventSeq"];
		const hubKey = record["hubKey"];
		tasks.set(workerId, {
			taskId,
			state: state as ExternalTaskState,
			...(delivery === "queued" || delivery === "wake_sent"
				? { delivery }
				: {}),
			...(typeof summary === "string" ? { summary } : {}),
			...(typeof hubEventSeq === "number" && Number.isSafeInteger(hubEventSeq)
				? { hubEventSeq }
				: {}),
			...(typeof hubKey === "string" ? { hubKey } : {}),
		});
	}
	return tasks;
}

export function externalAssignments(
	ctx: ExtensionContext,
	backend: ExternalBackend,
	machine: string,
	includeLegacy = true,
): Map<string, ExternalAssignment> {
	const parent = ctx.sessionManager.getSessionId();
	const assignments = new Map<string, ExternalAssignment>();
	const watches = new Map<string, boolean>();
	for (const entry of ctx.sessionManager.getBranch()) {
		if (entry.type !== "custom") continue;
		const data: unknown = entry.data;
		if (!data || typeof data !== "object") continue;
		const record = data as Record<string, unknown>;
		if (record["parent"] !== parent) continue;
		if (entry.customType === WATCH_ENTRY) {
			const workerId = readRecordWorkerId(record);
			const enabled = record["enabled"];
			if (
				record["backend"] === backend &&
				record["machine"] === machine &&
				workerId &&
				typeof enabled === "boolean"
			)
				watches.set(workerId, enabled);
			continue;
		}
		if (entry.customType !== ENTRY && entry.customType !== LEGACY_ENTRY)
			continue;
		const terminal = record["terminal"];
		const name = record["name"];
		if (typeof terminal !== "string" || typeof name !== "string") continue;
		if (entry.customType === LEGACY_ENTRY) {
			if (!includeLegacy) continue;
			const thread = record["thread"];
			if (typeof thread !== "string") continue;
			assignments.set(terminal, { name, harness: "agy", thread });
			continue;
		}
		const harness = record["harness"];
		const thread = record["thread"];
		if (
			record["backend"] !== backend ||
			record["machine"] !== machine ||
			!isExternalHarness(harness) ||
			(thread !== undefined && typeof thread !== "string")
		)
			continue;
		const pid = record["pid"];
		const createdMs = record["createdMs"];
		const workerId = readRecordWorkerId(record);
		const direct = workerId !== undefined && record["direct"] === true;
		const hubMode =
			record["hubMode"] === "http" || record["hubMode"] === "local"
				? record["hubMode"]
				: undefined;
		const hubId =
			typeof record["hubId"] === "string" && record["hubId"].trim()
				? record["hubId"].trim()
				: undefined;
		const hubUrl =
			typeof record["hubUrl"] === "string" && record["hubUrl"].trim()
				? record["hubUrl"].trim()
				: undefined;
		const hubArchivePath =
			typeof record["hubArchivePath"] === "string" &&
			record["hubArchivePath"].trim()
				? record["hubArchivePath"].trim()
				: undefined;
		const boardId =
			typeof record["boardId"] === "string" && record["boardId"].trim()
				? record["boardId"].trim()
				: undefined;
		const boardSessionRef =
			typeof record["boardSessionRef"] === "string" &&
			record["boardSessionRef"].trim()
				? record["boardSessionRef"].trim()
				: undefined;
		assignments.set(terminal, {
			name,
			harness,
			...(workerId !== undefined
				? {
						workerId,
						...(direct ? { direct: true as const } : {}),
					}
				: {}),
			...(hubMode ? { hubMode } : {}),
			...(hubId ? { hubId } : {}),
			...(hubUrl ? { hubUrl } : {}),
			...(hubArchivePath ? { hubArchivePath } : {}),
			...(boardId ? { boardId } : {}),
			...(boardSessionRef ? { boardSessionRef } : {}),
			...(typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0
				? { pid }
				: {}),
			...(typeof createdMs === "number" &&
			Number.isSafeInteger(createdMs) &&
			createdMs >= 0
				? { createdMs }
				: {}),
			...(typeof thread === "string" ? { thread } : {}),
		});
	}
	const tasks = externalTasks(ctx, backend, machine);
	for (const assignment of assignments.values()) {
		if (assignment.direct && assignment.workerId) {
			assignment.watched = watches.get(assignment.workerId) ?? true;
			const task = tasks.get(assignment.workerId);
			if (task) assignment.task = task;
		}
	}
	return assignments;
}
