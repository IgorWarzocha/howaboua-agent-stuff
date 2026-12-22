import { described, obj, oneOf, opt, str } from "@earendil-works/pi-roam/v1";
import type { CodeModeTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import type { HeldServer } from "./servers.ts";
import { TASKS_TOOL, taskLine } from "../shared/tool-copy.ts";
import { RunningTasks, TaskResult } from "./running-tasks.ts";
import { need, said, TOOL_NAMES } from "./tool-parts.ts";

export function tasksTool(servers: readonly HeldServer[]): CodeModeTool {
	return defineTool({
		name: TOOL_NAMES.tasks,
		description: TASKS_TOOL.description,
		parameters: obj({
			action: oneOf("status", "wait", "cancel"),
			id: opt(described(str(), TASKS_TOOL.id)),
		}),
		structuredOutputSchema: str(),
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
			if (args.action === "cancel") {
				const task = await api.commit(async (tx) => {
					const { tasks } = await tx.doc(RunningTasks);
					const own = tasks.find((running) => running.id === id);
					return (
						own && { thing: own.thing, taskId: own.taskId, tool: own.tool }
					);
				}, context);
				const server = servers.find(({ held }) => held.thing === task?.thing);
				if (!task || !server) throw new Error(`No running task ${id}`);
				await server.use.cancelTask({ taskId: task.taskId }, context);
				return said(`Asked ${server.part} to stop ${id}. It may still finish.`);
			}
			const result = await api.readSignal(TaskResult, id, context);
			if (result?.kind === "value") return said(result.value);
			const found = await api.commit(async (tx) => {
				const { tasks } = await tx.doc(RunningTasks);
				const own = tasks.find((running) => running.id === id);
				if (own && !own.waiting.includes(api.taskId))
					own.waiting.push(api.taskId);
				return own !== undefined;
			}, context);
			if (!found) throw new Error(`No running task ${id}`);
			return { kind: "sleep", signals: [TaskResult.key(id)] };
		},
	});
}
