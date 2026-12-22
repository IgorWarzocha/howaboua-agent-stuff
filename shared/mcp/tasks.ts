// Long-running tool calls (the Tasks extension): the server answers a call with a task, which is polled
// until it ends. Notifications only make the next look at it come sooner.
import type { CallToolResult } from "@earendil-works/pi-mcp";
import type { McpConnection } from "./connection.ts";
import { follow } from "./subscriptions.ts";
import {
	errorMessage,
	INVALID_PARAMS,
	isObject,
	type JsonObject,
	pause,
	protocolErrorCode,
} from "./protocol.ts";

const DEFAULT_POLL_MS = 2_000;
const MIN_POLL_MS = 500;
/** How long to rely on notifications alone once the server agreed to send them. */
const FOLLOWED_POLL_MS = 30_000;
const MAX_FAILURE_PAUSE_MS = 60_000;

type TaskStatus =
	| "working"
	| "input_required"
	| "completed"
	| "failed"
	| "cancelled";

const STATUSES: readonly TaskStatus[] = [
	"working",
	"input_required",
	"completed",
	"failed",
	"cancelled",
];

export interface Task {
	readonly taskId: string;
	readonly status: TaskStatus;
	readonly statusMessage?: string;
	readonly createdAt?: string;
	readonly ttlMs: number | null;
	readonly pollIntervalMs: number;
	readonly result?: CallToolResult;
	readonly error?: string;
	readonly inputRequests: Readonly<
		Record<string, { readonly method: string; readonly params: unknown }>
	>;
}

export type TaskEnd =
	| { readonly kind: "completed"; readonly result: CallToolResult }
	| { readonly kind: "failed"; readonly message: string }
	| { readonly kind: "cancelled"; readonly message?: string };

function readResult(value: JsonObject): CallToolResult {
	const content = value["content"];
	return {
		...value,
		content: Array.isArray(content) ? content : [],
	} as CallToolResult;
}

/** A task as created or polled. Only a polled one carries its result. */
export function readTask(value: JsonObject): Task {
	const { taskId, status, statusMessage, createdAt, ttlMs, pollIntervalMs } =
		value;
	const known = STATUSES.find((candidate) => candidate === status);
	if (typeof taskId !== "string" || taskId === "" || !known)
		throw new Error("The server sent an invalid task");
	const { inputRequests: requests, result } = value;
	return {
		taskId,
		status: known,
		...(typeof statusMessage === "string" ? { statusMessage } : {}),
		...(typeof createdAt === "string" ? { createdAt } : {}),
		ttlMs: typeof ttlMs === "number" ? ttlMs : null,
		pollIntervalMs:
			typeof pollIntervalMs === "number" && Number.isFinite(pollIntervalMs)
				? Math.max(MIN_POLL_MS, pollIntervalMs)
				: DEFAULT_POLL_MS,
		...(known === "completed" && isObject(result)
			? { result: readResult(result) }
			: {}),
		...(known === "failed" ? { error: failure(value["error"]) } : {}),
		inputRequests: readInputRequests(requests),
	};
}

/** The questions of a task or a tool call, by the key their answers go back under. */
export function readInputRequests(value: unknown): Task["inputRequests"] {
	return Object.fromEntries(
		Object.entries(isObject(value) ? value : {}).flatMap(([key, request]) =>
			isObject(request) && typeof request["method"] === "string"
				? [[key, { method: request["method"], params: request["params"] }]]
				: [],
		),
	);
}

function failure(value: unknown): string {
	return isObject(value) && typeof value["message"] === "string"
		? value["message"]
		: "The task failed";
}

function endOf(task: Task): TaskEnd | undefined {
	switch (task.status) {
		case "completed":
			return task.result && { kind: "completed", result: task.result };
		case "failed":
			return { kind: "failed", message: task.error ?? "The task failed" };
		case "cancelled":
			return {
				kind: "cancelled",
				...(task.statusMessage === undefined
					? {}
					: { message: task.statusMessage }),
			};
		default:
			return undefined;
	}
}

export async function getTask(
	connection: McpConnection,
	taskId: string,
	signal?: AbortSignal,
): Promise<Task> {
	const task = readTask(
		await connection.request("tasks/get", { taskId }, signal ? { signal } : {}),
	);
	if (task.status === "completed" && !task.result)
		return { ...task, result: { content: [] } };
	return task;
}

/** Asks the server to stop a task. It may still finish. */
export async function cancelTask(
	connection: McpConnection,
	taskId: string,
): Promise<void> {
	await connection.request("tasks/cancel", { taskId });
}

/**
 * Follows a task to its end, handing what it asks for to the person. Rejects when `signal` aborts or the
 * connection goes: the task runs on, and following it again picks it up.
 */
export async function followTask(
	connection: McpConnection,
	started: Task,
	options: {
		readonly signal: AbortSignal;
		readonly callId?: string;
		readonly onUpdate?: (task: Task) => void;
	},
): Promise<TaskEnd> {
	const { taskId } = started;
	const stop = new AbortController();
	const signal = AbortSignal.any([
		options.signal,
		connection.closed,
		stop.signal,
	]);
	let followed = false;
	let received: Task | undefined;
	let wake = new AbortController();
	const off = connection.onNotification("notifications/tasks", (params) => {
		if (!isObject(params) || params["taskId"] !== taskId) return;
		try {
			received = readTask(params);
		} catch {
			// The next poll reads the task again.
		}
		wake.abort();
	});
	void follow(connection, { taskIds: [taskId] }, signal, (accepted) => {
		const ids = accepted["taskIds"];
		followed = Array.isArray(ids) && ids.includes(taskId);
	});

	const answered = new Set<string>();
	const asking = new Map<string, AbortController>();
	let refused: Error | undefined;
	const answer = async (key: string, method: string, params: unknown) => {
		const asked = new AbortController();
		asking.set(key, asked);
		try {
			const response = await connection.answerInput(method, params, {
				signal: AbortSignal.any([asked.signal, signal]),
				...(options.callId === undefined ? {} : { callId: options.callId }),
			});
			if (asked.signal.aborted || signal.aborted) return;
			await connection.request(
				"tasks/update",
				{ taskId, inputResponses: { [key]: response } },
				{ signal },
			);
			answered.add(key);
		} catch (error) {
			if (asked.signal.aborted || signal.aborted) return;
			refused = new Error(errorMessage(error), { cause: error });
		} finally {
			asking.delete(key);
			wake.abort();
		}
	};

	let task = started;
	let failures = 0;
	try {
		for (;;) {
			signal.throwIfAborted();
			if (refused) {
				await cancelTask(connection, taskId).catch(() => undefined);
				return { kind: "failed", message: refused.message };
			}
			options.onUpdate?.(task);
			const end = endOf(task);
			if (end) return end;
			const open = task.status === "input_required" ? task.inputRequests : {};
			for (const [key, asked] of asking) if (!(key in open)) asked.abort();
			for (const [key, { method, params }] of Object.entries(open))
				if (!answered.has(key) && !asking.has(key))
					void answer(key, method, params);

			if (!wake.signal.aborted) {
				const wait =
					failures > 0
						? Math.min(MAX_FAILURE_PAUSE_MS, 1_000 * 2 ** failures)
						: followed
							? Math.max(FOLLOWED_POLL_MS, task.pollIntervalMs)
							: task.pollIntervalMs;
				await pause(wait, AbortSignal.any([signal, wake.signal]));
			}
			signal.throwIfAborted();
			wake = new AbortController();
			if (received) {
				task = received;
				received = undefined;
				failures = 0;
				continue;
			}
			try {
				task = await getTask(connection, taskId, signal);
				failures = 0;
			} catch (error) {
				signal.throwIfAborted();
				const code = protocolErrorCode(error);
				if (code === INVALID_PARAMS)
					return {
						kind: "failed",
						message: "The server no longer knows this task",
					};
				if (needsPerson(error)) throw error;
				failures++;
			}
		}
	} finally {
		off();
		stop.abort();
	}
}

/** A sign-in is needed: waiting brings nothing. */
function needsPerson(error: unknown): boolean {
	return (
		error instanceof Error &&
		(error.name === "McpAuthRequiredError" ||
			error.name === "McpOAuthAuthorizationRequiredError")
	);
}
