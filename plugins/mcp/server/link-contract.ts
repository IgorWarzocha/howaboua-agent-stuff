// A server's connection on Pi's side, shared by everyone who holds the server.
import { method, nul, obj, opt, str } from "@earendil-works/pi-roam/v1";
import type { Reference } from "@earendil-works/pi-roam/v1";
import { agentMethods, agentState, appMethods } from "../contract.ts";
import { mcpPlugin } from "../plugin.ts";

export const McpLink = mcpPlugin.local("link", {
	version: 1,
	/** A server's thing, or a server of an mcp.json file as `fileLink` names it. */
	params: { server: str() },
	members: {
		...agentState,
		...agentMethods,
		...appMethods,
		reconnect: method(undefined, nul()),
		challenge: method(
			undefined,
			obj({
				resourceMetadataUrl: opt(str()),
				scope: opt(str()),
				error: opt(str()),
			}),
		),
	},
});
export type Link = Reference<typeof McpLink>;
