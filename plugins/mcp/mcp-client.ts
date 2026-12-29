// The MCP client the shared code runs on: the running Pi's own.
export {
	McpClient,
	McpConnectionClosedError,
	McpError,
	McpHttpError,
	McpSessionExpiredError,
	McpTimeoutError,
	STATELESS_PROTOCOL_VERSION,
} from "@earendil-works/pi-roam/v1/server";
