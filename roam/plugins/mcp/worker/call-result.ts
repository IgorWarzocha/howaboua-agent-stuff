// A finished call's result as the agent reads it, with the app that shows it to the person.
import type {
	Context,
	JsonObject,
	JsonValue,
} from "@earendil-works/pi-roam/v1";
import {
	type CallToolResult,
	type ToolExecutionApi,
	toMcpModelContent,
} from "@earendil-works/pi-roam/v1/worker";
import type { McpTool } from "../contract.ts";
import { AppShown } from "../entries.ts";
import { appShown } from "../shared/tool-copy.ts";
import { shownApp } from "./app-entry.ts";
import type { HeldServer } from "./servers.ts";

export async function finish(
	{ held, part }: HeldServer,
	tool: McpTool,
	args: JsonObject,
	result: CallToolResult,
	api: ToolExecutionApi,
	context: Context,
) {
	const content = await toMcpModelContent(part, result);
	const isError = result.isError === true;
	if (
		isError &&
		!content.some((block) => block.type === "text" && block.text.trim())
	)
		content.push({ type: "text", text: `${part}/${tool.name} failed.` });
	if (tool.app !== "") {
		await api.commit(
			(tx) =>
				tx.appendEntry(AppShown, api.conversationId, {
					data: shownApp(
						{
							thing: held.thing,
							server: part,
							tool: tool.name,
							title: tool.title || tool.name,
							app: tool.app,
							args,
						},
						result,
					),
				}),
			context,
		);
		content.push({ type: "text", text: appShown("in the conversation") });
	}
	const { _meta: _dropped, ...whole } = result;
	return {
		output: content,
		isError,
		structuredOutput: whole as unknown as JsonValue,
	};
}
