import type { JsonObject } from "@earendil-works/pi-roam/v1";
import type { CallToolResult } from "@earendil-works/pi-roam/v1/worker";
import type { TaskInput } from "./task-run.ts";

const MAX_KEPT_RESULT = 256 * 1024;

export function shownApp(
	input: Pick<TaskInput, "app" | "args" | "part" | "server" | "title" | "tool">,
	result: CallToolResult,
) {
	const { app, args, part, server, title, tool } = input;
	const kept = JSON.stringify(result).length <= MAX_KEPT_RESULT;
	return {
		from: server,
		server: part,
		tool,
		title,
		uri: app,
		args,
		...(kept ? { result: result as unknown as JsonObject } : {}),
	};
}
