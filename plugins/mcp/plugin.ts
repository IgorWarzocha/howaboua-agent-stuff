// Plugin identity helper for howaboua.mcp.

import { type contribute, plugin } from "@earendil-works/pi-roam/v1";

export type RoamFacetHost = Parameters<typeof contribute>[0];
export type FacetSelf = Parameters<Parameters<typeof contribute>[2]>[0];
/** What an object uses to read others and to make its own values. */
export type LinkSelf = Pick<FacetSelf, "derive" | "get" | "registry">;

export const mcpPlugin = plugin("howaboua.mcp");
type McpValue = ReturnType<typeof mcpPlugin.thingValue>;
export type RoamContext = Parameters<McpValue["start"]>[2];
export type LiveContext = Parameters<Parameters<FacetSelf["onLive"]>[0]>[0];
