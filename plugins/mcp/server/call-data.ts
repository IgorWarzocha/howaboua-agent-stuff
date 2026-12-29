// Tool calls and tasks as the kind's methods carry them.
import type { McpCallRound, McpTask } from "../contract.ts";
import type { Task } from "../shared/tasks.ts";
import type { ToolRound } from "../shared/tool-calls.ts";

export const taskData = (task: Task): McpTask => ({
	taskId: task.taskId,
	status: task.status,
	pollIntervalMs: Math.round(task.pollIntervalMs),
	inputRequests: { ...task.inputRequests },
	...(task.statusMessage === undefined
		? {}
		: { statusMessage: task.statusMessage }),
	...(task.result === undefined ? {} : { result: task.result }),
	...(task.error === undefined ? {} : { error: task.error }),
});

export function roundData(round: ToolRound): McpCallRound {
	switch (round.kind) {
		case "complete":
			return round;
		case "task":
			return { kind: "task", task: taskData(round.task) };
		case "input":
			return {
				kind: "input",
				requests: { ...round.requests },
				...(round.requestState === undefined
					? {}
					: { requestState: round.requestState }),
			};
	}
}
