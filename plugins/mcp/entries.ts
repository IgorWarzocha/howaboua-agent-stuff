// What the plugin adds to a conversation.
import type { McpServerId } from "./contract.ts";
import { mcpPlugin } from "./plugin.ts";
import type { JsonObject, SessionId } from "@earendil-works/pi-roam/v1";

export type AppData = {
	readonly from:
		| { readonly thing: McpServerId }
		| { readonly session: SessionId; readonly link: string };
	/** What the agent calls the server. */
	readonly server: string;
	readonly tool: string;
	readonly title: string;
	readonly uri: string;
	readonly args: JsonObject;
	/** Left out when it was too large to keep. */
	readonly result?: JsonObject;
};

/** An app with the tool call it shows. The agent doesn't see it. */
export const AppShown = mcpPlugin.entry<AppData>("app");

/** What apps told the agent about themselves. */
export const AppNote = mcpPlugin.entry<{ readonly servers: string[] }>(
	"app-note",
);
