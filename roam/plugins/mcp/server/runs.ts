// What a server runs, as device policy judges it.
import { obj, type Static } from "@earendil-works/pi-roam/v1";
import { runBlock, type ThingRuns } from "@earendil-works/pi-roam/v1/server";
import { McpTransport } from "../contract.ts";

/** A make's input once its program has a place. */
export const McpPrepared = obj({ transport: McpTransport });
export type McpPrepared = Static<typeof McpPrepared>;

export function runsOf(transport: McpTransport): ThingRuns {
	return transport.kind === "http"
		? { kind: "url", url: transport.url }
		: {
				kind: "command",
				command: transport.command,
				args: transport.args,
				folder: transport.folder ?? null,
			};
}

/** Why device policy keeps a server from running `transport` now, if it does. */
export const blockOf = (judged: object, transport: McpTransport) =>
	// Roam's own judgement, whose optional fields the wire types a little wider.
	runBlock(judged as Parameters<typeof runBlock>[0], runsOf(transport));
