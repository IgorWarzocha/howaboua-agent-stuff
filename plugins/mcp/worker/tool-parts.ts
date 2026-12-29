// What the tools beside the servers' own ones share. They have the terminal extension's names, arguments and
// wording; a server is named by its part of its tools' names.
import { agentTool } from "@earendil-works/pi-roam/v1";
import { McpServerKind } from "../contract.ts";
import type { HeldServer } from "./servers.ts";

const name = (short: string) => agentTool(McpServerKind.name, short);
export const TOOL_NAMES = {
	skills: name("mcp-skills"),
	events: name("mcp-events"),
	tasks: name("mcp-tasks"),
	resources: name("mcp-resources"),
};

export const said = (text: string) => ({
	output: [{ type: "text" as const, text }],
	structuredOutput: text,
});

export function need(value: string | undefined, what: string): string {
	if (!value) throw new Error(`${what} required`);
	return value;
}

export function findServer(
	servers: readonly HeldServer[],
	named: string | undefined,
) {
	const server = servers.find(({ part }) => part === need(named, "server"));
	if (server) return server;
	throw new Error(
		`No server ${named}. Servers: ${servers.map(({ part }) => part).join(", ") || "none"}`,
	);
}
