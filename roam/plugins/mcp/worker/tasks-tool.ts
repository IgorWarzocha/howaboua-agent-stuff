import {
	described,
	obj,
	oneOf,
	opt,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import type { CodeModeTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { withServer } from "./servers.ts";
import { TASKS_TOOL, taskLine } from "../shared/tool-copy.ts";
import {
	ResultContent,
	type RunningTask,
	RunningTasks,
	TaskResult,
} from "./running-tasks.ts";
import { need, said, TOOL_NAMES } from "./tool-parts.ts";

export function tasksTool(): CodeModeTool {
	return defineTool({
		name: TOOL_NAMES.tasks,
		description: TASKS_TOOL.description,
		parameters: obj({
			action: oneOf("status", "wait", "cancel"),
			id: opt(described(str(), TASKS_TOOL.id)),
		}),
		structuredOutputSchema: union([str(), obj({ content: ResultContent })]),
		replay: "safe",
		async execute(args, api, context) {
			if (args.action === "status")
				return said(
					await api.commit(async (tx) => {
						const { tasks } = await tx.doc(RunningTasks);
						return (
							tasks
								.filter((task) => task.conversation === api.conversationId)
								.map((task) =>
									taskLine(task.id, task.tool, {
										...task,
										ttlMs: null,
										pollIntervalMs: 0,
										inputRequests: {},
									}),
								)
								.join("\n") || "No tasks running."
						);
					}, context),
				);
			const id = need(args.id, "id");
			const ownsTask = (task: RunningTask) =>
				task.id === id && task.conversation === api.conversationId;
			if (args.action === "cancel") {
				const task = await api.commit(async (tx) => {
					const { tasks } = await tx.doc(RunningTasks);
					const own = tasks.find(ownsTask);
					return (
						own && { server: own.server, taskId: own.taskId, tool: own.tool }
					);
				}, context);
				if (!task) throw new Error(`No running task ${id}`);
				await withServer(task.server, context, (use) =>
					use.cancelTask({ taskId: task.taskId }, context),
				);
				return said(`Asked ${task.tool} to stop ${id}. It may still finish.`);
			}
			const result = await api.readSignal(TaskResult, id, context);
			if (result?.kind === "value") {
				const output = result.value;
				if (typeof output === "string") return said(output);
				// Scripts get pictures the way a direct call returns them.
				if (output.some(({ type }) => type === "image"))
					return { output, structuredOutput: { content: output } };
				return said(
					output
						.flatMap((block) => (block.type === "text" ? [block.text] : []))
						.join("\n"),
				);
			}
			const found = await api.commit(async (tx) => {
				const { tasks } = await tx.doc(RunningTasks);
				const own = tasks.find(ownsTask);
				if (own && !own.waiting.includes(api.taskId))
					own.waiting.push(api.taskId);
				return own !== undefined;
			}, context);
			if (!found) throw new Error(`No running task ${id}`);
			return { kind: "sleep", signals: [TaskResult.key(id)] };
		},
	});
}
