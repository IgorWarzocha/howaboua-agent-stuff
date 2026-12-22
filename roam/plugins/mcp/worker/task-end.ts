import {
	type CallToolResult,
	toMcpModelContent,
} from "@earendil-works/pi-roam/v1/worker";
import type { McpTask } from "../contract.ts";
import type { TaskEnd } from "../shared/tasks.ts";
import { taskEnded } from "../shared/tool-copy.ts";
import type { TaskInput } from "./task-run.ts";

export async function endText(
	{ id, server, tool }: Pick<TaskInput, "id" | "server" | "tool">,
	end: TaskEnd,
): Promise<string> {
	const content =
		end.kind === "completed" ? await toMcpModelContent(server, end.result) : [];
	return [
		taskEnded(id, `${server}/${tool}`, end),
		...content.map((block) => (block.type === "text" ? block.text : "[image]")),
	].join("\n");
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
