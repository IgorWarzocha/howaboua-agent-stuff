// The names the server's sign-in flow and the page's form share.
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import { McpServerKind } from "./contract.ts";

export const MCP_FLOW = flowOf(McpServerKind);
export const OAUTH = "oauth";
export const OAUTH_LOOPBACK = "oauth-loopback";
