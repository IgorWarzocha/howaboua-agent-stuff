// Pi's own MCP support keeps mcp.json, sign-in, exposure and `/mcp`. It connects through this transport,
// which answers it like a plain server and passes its requests to the shared connection underneath.
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
	type AuthProvider,
	type CallToolResult,
	type JsonRpcMessage,
	type JsonRpcRequest,
	LATEST_PROTOCOL_VERSION,
	type McpTransport,
	type McpTransportSendOptions,
	type ProgressNotification,
	StdioTransport,
	StreamableHttpTransport,
	type Tool,
} from "@earendil-works/pi-mcp";
import { type McpServerEntry, VERSION } from "@earendil-works/pi-coding-agent";
import { configValues, expandHome } from "./config-values.ts";
import { toolVisibleTo } from "./shared/apps.ts";
import { type ConnectOptions, McpConnection } from "./shared/connection.ts";
import {
	errorMessage,
	isObject,
	type JsonObject,
	METHOD_NOT_FOUND,
	protocolErrorCode,
} from "./shared/protocol.ts";
import { follow } from "./shared/subscriptions.ts";

const DEFAULT_TIMEOUT_SECONDS = 60;
const MAX_KEEP_ALIVE_MS = 15_000;
const INTERNAL_ERROR = -32603;

interface ToolCall {
	readonly tool: string;
	readonly args: JsonObject;
	readonly signal: AbortSignal;
	readonly onProgress: (progress: ProgressNotification) => void;
}

/** What the extension does with a server Pi connects. */
export interface ServerHost {
	readonly answerInput: ConnectOptions["answerInput"];
	readonly apps: boolean;
	/** A server connected. Runs once for each connection. */
	attach(entry: McpServerEntry, connection: McpConnection): void;
	toolsListed(connection: McpConnection, tools: readonly Tool[]): void;
	callTool(connection: McpConnection, call: ToolCall): Promise<CallToolResult>;
}

export function serverTransport(
	host: ServerHost,
	entry: McpServerEntry,
	cwd: string,
	authProvider: AuthProvider | undefined,
): McpTransport {
	return new ServerTransport(host, entry, cwd, authProvider);
}

type Listener<K extends "onMessage" | "onError" | "onClose"> = Parameters<
	McpTransport[K]
>[0];

/** Listeners in the order they came. */
class Listeners<Args extends unknown[]> {
	readonly #all = new Set<(...args: Args) => void>();
	add(listener: (...args: Args) => void): () => void {
		this.#all.add(listener);
		return () => void this.#all.delete(listener);
	}
	emit(...args: Args): void {
		for (const listener of this.#all) listener(...args);
	}
}

class ServerTransport implements McpTransport {
	readonly #host: ServerHost;
	readonly #entry: McpServerEntry;
	readonly #cwd: string;
	readonly #authProvider: AuthProvider | undefined;
	readonly #messages = new Listeners<[JsonRpcMessage]>();
	readonly #errors = new Listeners<[Error]>();
	readonly #closes = new Listeners<[]>();
	readonly #closing = new AbortController();
	#connection: McpConnection | undefined;
	#closed = false;

	constructor(
		host: ServerHost,
		entry: McpServerEntry,
		cwd: string,
		authProvider: AuthProvider | undefined,
	) {
		this.#host = host;
		this.#entry = entry;
		this.#cwd = cwd;
		this.#authProvider = authProvider;
	}

	onMessage(listener: Listener<"onMessage">) {
		return this.#messages.add(listener);
	}
	onError(listener: Listener<"onError">) {
		return this.#errors.add(listener);
	}
	onClose(listener: Listener<"onClose">) {
		return this.#closes.add(listener);
	}

	start(): Promise<void> {
		return Promise.resolve();
	}

	async close(): Promise<void> {
		this.#closing.abort();
		await this.#connection?.close();
		this.#emitClose();
	}

	/**
	 * Failures of the connection reject, as they do in Pi's transports: Pi tells a needed sign-in from the
	 * error its own auth provider threw. Only what the server answered becomes a response.
	 */
	async send(
		message: JsonRpcMessage,
		{ signal }: McpTransportSendOptions = {},
	): Promise<void> {
		if (!("method" in message) || !("id" in message)) return;
		if (message.method === "initialize") {
			await this.#connect();
			this.#respond(message, this.#description());
			return;
		}
		const stop = AbortSignal.any([
			this.#closing.signal,
			...(signal ? [signal] : []),
		]);
		try {
			this.#respond(message, await this.#answer(message, stop));
		} catch (error) {
			const code = protocolErrorCode(error);
			if (code === undefined && this.#isConnectionFailure(error)) throw error;
			this.#messages.emit({
				jsonrpc: "2.0",
				id: message.id,
				error: { code: code ?? INTERNAL_ERROR, message: errorMessage(error) },
			});
		}
	}

	#isConnectionFailure(error: unknown): boolean {
		return (
			this.#connection?.closed.aborted === true ||
			(error instanceof Error &&
				(error.name === "McpOAuthAuthorizationRequiredError" ||
					error.name === "AbortError"))
		);
	}

	#respond(request: JsonRpcRequest, result: unknown): void {
		this.#messages.emit({ jsonrpc: "2.0", id: request.id, result });
	}

	#notify(method: string, params: JsonObject): void {
		if (!this.#closed) this.#messages.emit({ jsonrpc: "2.0", method, params });
	}

	#emitClose(): void {
		if (this.#closed) return;
		this.#closed = true;
		this.#closes.emit();
	}

	get #timeoutMs(): number {
		return (this.#entry.config.timeout ?? DEFAULT_TIMEOUT_SECONDS) * 1_000;
	}

	async #connect(): Promise<void> {
		const { config, name } = this.#entry;
		const { answerInput, apps } = this.#host;
		const connection = await McpConnection.open({
			server: name,
			client: { name: "pi", version: VERSION },
			transport: (fetch) =>
				"url" in config
					? new StreamableHttpTransport({
							url: config.url,
							headers: configValues(config.headers, `${name} header`),
							...(this.#authProvider
								? { authProvider: this.#authProvider }
								: {}),
							fetch,
						})
					: new StdioTransport({
							command: expandHome(config.command),
							args: (config.args ?? []).map(expandHome),
							cwd: resolve(this.#cwd, expandHome(config.cwd ?? ".")),
							env: configValues(config.env, `${name} env`),
							stderr: "pipe",
						}),
			...(config.protocol ? { protocol: config.protocol } : {}),
			timeoutMs: this.#timeoutMs,
			roots: [
				{ uri: pathToFileURL(this.#cwd).href, name: basename(this.#cwd) },
			],
			logLevel: "info",
			apps,
			...(answerInput ? { answerInput } : {}),
			signal: this.#closing.signal,
		});
		this.#connection = connection;
		connection.onNotification("notifications/message", (params) => {
			if (isObject(params)) this.#notify("notifications/message", params);
		});
		connection.onNotification("notifications/tools/list_changed", () =>
			this.#notify("notifications/tools/list_changed", {}),
		);
		connection.closed.addEventListener("abort", () => this.#emitClose(), {
			once: true,
		});
		if (connection.capabilities.tools?.listChanged) {
			let opened = false;
			void follow(
				connection,
				{ toolsListChanged: true },
				connection.closed,
				() => {
					if (opened) this.#notify("notifications/tools/list_changed", {});
					opened = true;
				},
			);
		}
		this.#host.attach(this.#entry, connection);
	}

	#description(): JsonObject {
		const { capabilities, instructions, serverInfo } = this.#live();
		return {
			protocolVersion: LATEST_PROTOCOL_VERSION,
			capabilities: {
				...(capabilities.tools ? { tools: { listChanged: true } } : {}),
				...(capabilities.resources ? { resources: {} } : {}),
			},
			serverInfo: serverInfo ?? { name: this.#entry.name, version: "" },
			...(instructions ? { instructions } : {}),
		};
	}

	#live(): McpConnection {
		if (!this.#connection) throw new Error("The server isn't connected");
		return this.#connection;
	}

	async #answer(message: JsonRpcRequest, signal: AbortSignal): Promise<object> {
		const connection = this.#live();
		const params = isObject(message.params) ? message.params : {};
		switch (message.method) {
			case "ping":
				return {};
			case "tools/list": {
				const tools = await connection.listTools({ signal });
				this.#host.toolsListed(connection, tools);
				return { tools: tools.filter((tool) => toolVisibleTo(tool, "model")) };
			}
			case "tools/call":
				return this.#call(connection, params, signal);
			case "resources/list":
			case "resources/templates/list":
			case "resources/read": {
				const { _meta: _ignored, ...asked } = params;
				return connection.request(message.method, asked, { signal });
			}
			default:
				throw Object.assign(new Error(`Method not found: ${message.method}`), {
					name: "McpError",
					code: METHOD_NOT_FOUND,
				});
		}
	}

	async #call(
		connection: McpConnection,
		params: JsonObject,
		signal: AbortSignal,
	): Promise<object> {
		const { name, arguments: args, _meta: meta } = params;
		if (typeof name !== "string") throw new Error("Missing tool name");
		const progressToken = isObject(meta) ? meta["progressToken"] : undefined;
		let last: JsonObject = { progress: 0, message: "Working…" };
		const report = () => {
			if (progressToken !== undefined)
				this.#notify("notifications/progress", { ...last, progressToken });
		};
		// Pi gives up on a silent call. This connection keeps the time itself, and stops it for the person.
		const keepAlive = setInterval(
			report,
			Math.min(MAX_KEEP_ALIVE_MS, this.#timeoutMs / 3),
		);
		try {
			return await this.#host.callTool(connection, {
				tool: name,
				args: isObject(args) ? args : {},
				signal,
				onProgress: (progress) => {
					last = { ...progress };
					report();
				},
			});
		} finally {
			clearInterval(keepAlive);
		}
	}
}
