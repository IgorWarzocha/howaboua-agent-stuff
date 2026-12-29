import {
	type CallToolResult,
	toMcpModelContent,
} from "@earendil-works/pi-roam/v1/worker";
import type { McpTask } from "../contract.ts";
import type { TaskEnd } from "../shared/tasks.ts";
import { taskEnded } from "../shared/tool-copy.ts";
import type { TaskInput } from "./task-run.ts";

export async function endContent(
	{ id, part, tool }: Pick<TaskInput, "id" | "part" | "tool">,
	end: TaskEnd,
) {
	const content =
		end.kind === "completed" ? await toMcpModelContent(part, end.result) : [];
	return [
		{ type: "text" as const, text: taskEnded(id, `${part}/${tool}`, end) },
		...content,
	] as const;
}

export function endOf(task: McpTask): TaskEnd | undefined {
	switch (task.status) {
		case "completed":
			return { kind: "completed", result: task.result as CallToolResult };
		case "failed":
			return { kind: "failed", message: task.error ?? "The task failed" };
		case "cancelled":
			return {
				kind: "cancelled",
				...(task.statusMessage ? { message: task.statusMessage } : {}),
			};
		default:
			return undefined;
	}
}
