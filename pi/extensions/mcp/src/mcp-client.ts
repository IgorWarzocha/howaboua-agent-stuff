// The MCP client the shared code runs on. Pi bundles its own copy, which extensions can't reach.
export {
	McpClient,
	McpConnectionClosedError,
	McpError,
	McpHttpError,
	McpSessionExpiredError,
	McpTimeoutError,
	STATELESS_PROTOCOL_VERSION,
} from "@earendil-works/pi-mcp";
