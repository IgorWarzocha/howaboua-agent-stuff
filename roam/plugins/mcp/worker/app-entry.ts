import type { JsonObject } from "@earendil-works/pi-roam/v1";
import type { CallToolResult } from "@earendil-works/pi-roam/v1/worker";
import type { TaskInput } from "./task-run.ts";

const MAX_KEPT_RESULT = 256 * 1024;

export function shownApp(
	input: Pick<
		TaskInput,
		"app" | "args" | "server" | "thing" | "title" | "tool"
	>,
	result: CallToolResult,
) {
	const { app, args, server, thing, title, tool } = input;
	const kept = JSON.stringify(result).length <= MAX_KEPT_RESULT;
	return {
		thing,
		server,
		tool,
		title,
		uri: app,
		args,
		...(kept ? { result: result as unknown as JsonObject } : {}),
	};
}
