import {
	bool,
	type JsonValue,
	obj,
	oneOf,
	opt,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import {
	type CallToolResult,
	toMcpModelContent,
} from "@earendil-works/pi-roam/v1/worker";
import type { CodeModeTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import type { HeldServer } from "./servers.ts";
import { findServer, need, TOOL_NAMES } from "./tool-parts.ts";

export function resourcesTool(servers: readonly HeldServer[]): CodeModeTool {
	return defineTool({
		name: TOOL_NAMES.resources,
		description:
			"Data MCP servers offer. list: one page of a server's resources, or of its address templates with templates. read: one by its address.",
		parameters: obj({
			action: oneOf("list", "read"),
			server: str(),
			uri: opt(str()),
			templates: opt(bool()),
			cursor: opt(str()),
		}),
		structuredOutputSchema: unknown(),
		replay: "safe",
		async execute(args, api, context) {
			const { part, use } = await findServer(servers, args.server).here(
				api.conversationId,
				context,
			);
			if (args.action === "list") {
				const page = (await use.listResources(
					{
						templates: args.templates === true,
						...(args.cursor === undefined ? {} : { cursor: args.cursor }),
					},
					context,
				)) as JsonValue;
				return {
					output: [{ type: "text", text: JSON.stringify(page) }],
					structuredOutput: page,
				};
			}
			const result = (await use.readResource(
				{ uri: need(args.uri, "uri") },
				context,
			)) as { contents?: unknown };
			const contents = Array.isArray(result.contents) ? result.contents : [];
			return {
				output: await toMcpModelContent(part, {
					content: contents.map((resource: unknown) => ({
						type: "resource",
						resource,
					})) as CallToolResult["content"],
				}),
				structuredOutput: { contents } as unknown as JsonValue,
			};
		},
	});
}
