// Plugin identity helper for howaboua.mcp.

import { type contribute, plugin } from "@earendil-works/pi-roam/v1";

export type RoamFacetHost = Parameters<typeof contribute>[0];
export type FacetSelf = Parameters<Parameters<typeof contribute>[2]>[0];

export const mcpPlugin = plugin("howaboua.mcp");
type McpValue = ReturnType<typeof mcpPlugin.thingValue>;
export type RoamContext = Parameters<McpValue["start"]>[2];
