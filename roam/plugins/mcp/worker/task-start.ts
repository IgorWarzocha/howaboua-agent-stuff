import {
	BACKGROUND_CONTEXT,
	type Context,
	type JsonObject,
	type JsonValue,
} from "@earendil-works/pi-roam/v1";
import type { ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import type { McpTask, McpTool } from "../contract.ts";
import { pause } from "../shared/protocol.ts";
import type { Task } from "../shared/tasks.ts";
import { taskEnded, taskStarted } from "../shared/tool-copy.ts";
import { finish } from "./call-result.ts";
import { RunningTasks } from "./running-tasks.ts";
import type { HeldServer } from "./servers.ts";
import { endOf } from "./task-end.ts";
import { TaskRun } from "./task-run.ts";

/** How long a call waits for its task before it leaves it running. */
const GRACE_MS = 10_000;
const MIN_LOOK_MS = 500;

/** Waits a moment for a short task. A longer one goes on with the conversation. */
export async function runTask(
	server: HeldServer,
	tool: McpTool,
	args: JsonObject,
	started: McpTask,
	api: ToolExecutionApi,
	context: Context,
) {
	const { part, ref, use } = server;
	const { taskId } = started;
	const signal = context.abortSignal ?? new AbortController().signal;
	const giveUp = api.now() + GRACE_MS;
	let task = started;
	try {
		for (;;) {
			const end = endOf(task);
			if (end?.kind === "completed" && task.result !== undefined)
				return await finish(server, tool, args, end.result, api, context);
			if (end && end.kind !== "completed") {
				const text = taskEnded(taskId, `${part}/${tool.name}`, end);
				return {
					output: [{ type: "text" as const, text }],
					isError: true as const,
				};
			}
			const wait = Math.max(MIN_LOOK_MS, task.pollIntervalMs);
			if (task.status === "input_required" || api.now() + wait > giveUp) break;
			await pause(wait, signal);
			signal.throwIfAborted();
			try {
				task = await use.getTask({ taskId }, context);
			} catch (error) {
				if (signal.aborted) throw error;
				// Already accepted: let TaskRun retry the poll, never the tool call.
				break;
			}
		}
	} catch (error) {
		// Stopped by the person: the task goes with its call.
		if (signal.aborted)
			await use
				.cancelTask({ taskId }, BACKGROUND_CONTEXT)
				.catch(() => undefined);
		throw error;
	}
	const id = await api.commit(async (tx) => {
		const doc = await tx.doc(RunningTasks);
		const id = `t${++doc.started}`;
		doc.tasks.push({
			id,
			server: ref,
			tool: `${part}/${tool.name}`,
			taskId,
			conversation: api.conversationId,
			status: task.status,
			...(task.statusMessage ? { statusMessage: task.statusMessage } : {}),
			waiting: [],
		});
		return id;
	}, context);
	await api.createTask(
		TaskRun,
		{
			id,
			server: ref,
			part,
			tool: tool.name,
			title: tool.title || tool.name,
			app: tool.app,
			args,
			taskId,
			conversationId: api.conversationId,
			callId: api.callId,
		},
		{
			key: "task",
			ownership: { kind: "conversation" },
			background: true,
		},
		context,
	);
	const text = taskStarted(id, task as unknown as Task);
	return {
		output: [{ type: "text" as const, text }],
		structuredOutput: {
			content: [{ type: "text", text }],
		} as unknown as JsonValue,
	};
}
