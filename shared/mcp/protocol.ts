// Names and wire readers shared by the MCP client's parts. Safe to import in a browser.

export const APPS_EXTENSION = "io.modelcontextprotocol/ui";
export const TASKS_EXTENSION = "io.modelcontextprotocol/tasks";
export const SKILLS_EXTENSION = "io.modelcontextprotocol/skills";
export const EVENTS_EXTENSION = "io.modelcontextprotocol/events";

export const APP_MIME_TYPE = "text/html;profile=mcp-app";

export const INVALID_PARAMS = -32602;
export const METHOD_NOT_FOUND = -32601;

export type JsonObject = Record<string, unknown>;

export function isObject(value: unknown): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** The code of a JSON-RPC error answered by the server; undefined for every other failure. */
export function protocolErrorCode(error: unknown): number | undefined {
	return error instanceof Error &&
		error.name === "McpError" &&
		"code" in error &&
		typeof error.code === "number"
		? error.code
		: undefined;
}

/** Waits `ms`, or until `signal` aborts. Never rejects. */
export function pause(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal.aborted) return resolve();
		const done = () => {
			clearTimeout(timer);
			signal.removeEventListener("abort", done);
			resolve();
		};
		const timer = setTimeout(done, ms);
		signal.addEventListener("abort", done, { once: true });
	});
}
