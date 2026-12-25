// The names the server's sign-in flow and the page's form share.
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import { McpServerKind } from "./contract.ts";
import { McpFilesKind } from "./files-kind.ts";

export const MCP_FLOW = flowOf(McpServerKind);
export const MCP_FILES_FLOW = flowOf(McpFilesKind);
export const OAUTH = "oauth";
export const OAUTH_LOOPBACK = "oauth-loopback";
export const OAUTH_OWN_APP = "oauth-own-app";
