// The session's running tasks, saved with it.
import { arr, lit, obj, str, union } from "@earendil-works/pi-roam/v1";
import {
	type ConversationId,
	defineDoc,
	defineSignal,
	type TaskId,
} from "@earendil-works/pi-roam/v1/worker";
import type { McpTask } from "../contract.ts";
import type { ServerRef } from "./servers.ts";
import { mcpPlugin } from "../plugin.ts";

export type RunningTask = {
	readonly id: string;
	readonly server: ServerRef;
	readonly tool: string;
	readonly taskId: string;
	readonly conversation: ConversationId;
	status: McpTask["status"];
	statusMessage?: string;
	/** Calls that wait for the result. It goes to them instead of a message. */
	waiting: TaskId[];
};

export const RunningTasks = defineDoc<{
	started: number;
	tasks: RunningTask[];
}>({
	kind: mcpPlugin.id("tasks"),
	version: 1,
	scope: "session",
	checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
	initial: () => ({ started: 0, tasks: [] }),
});

export const ResultContent = arr(
	union([
		obj({ type: lit("text"), text: str() }),
		obj({ type: lit("image"), data: str(), mimeType: str() }),
	]),
);

/** A task's result, for a call that waits for it. A plain text is one saved by an earlier version. */
export const TaskResult = defineSignal({
	name: mcpPlugin.id("task-result"),
	version: 1,
	schema: union([str(), ResultContent]),
});
