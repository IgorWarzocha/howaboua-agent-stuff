// One MCP server connection on Pi's MCP client, preferring the stateless revision (2026-07-28) that the
// extensions build on. Hosts open it again when it closes; an expired legacy session renews itself.
import type {
	ClientCapabilities,
	Implementation,
	LoggingLevel,
	McpClient,
	McpProtocolMode,
	McpTransport,
	ProgressNotification,
	Root,
	ServerCapabilities,
	Tool,
} from "@earendil-works/pi-mcp";
import {
	McpConnectionClosedError,
	McpSessionExpiredError,
	McpTimeoutError,
	STATELESS_PROTOCOL_VERSION,
} from "../mcp-client.ts";
import {
	type InputAnswer,
	type InputRequest,
	inputResponse,
	readInputRequest,
} from "./input.ts";
import {
	APP_MIME_TYPE,
	APPS_EXTENSION,
	EVENTS_EXTENSION,
	isObject,
	type JsonObject,
	SKILLS_EXTENSION,
	TASKS_EXTENSION,
} from "./protocol.ts";
import {
	type Fetch,
	type HeaderBinding,
	headerBindings,
	withRoutingHeaders,
} from "./routing-headers.ts";
import { Deadline } from "./deadline.ts";
import { RequestTap } from "./request-tap.ts";
import { openSession, type Session } from "./session.ts";

const STDERR_TAIL_CHARS = 2_000;

export interface InputContext {
	readonly signal: AbortSignal;
	/** The tool call that needs the input, when the server tied the request to one. */
	readonly callId?: string;
}

export interface ConnectOptions {
	/** The host's name for the server, never the server's own. */
	readonly server: string;
	readonly client: Implementation;
	/** A new transport. Over HTTP it sends its requests with `fetch`. */
	readonly transport: (fetch: Fetch) => McpTransport;
	/** What HTTP requests go out with. The machine's own unless given. */
	readonly fetch?: Fetch;
	readonly protocol?: McpProtocolMode;
	readonly timeoutMs: number;
	readonly roots?: readonly Root[];
	readonly logLevel?: LoggingLevel;
	/** Whether the host shows MCP Apps. */
	readonly apps: boolean;
	readonly answerInput?: (
		request: InputRequest,
		context: InputContext,
	) => Promise<InputAnswer>;
	/** Takes a question as the server sent it, for a host that reads and checks it elsewhere. */
	readonly answerQuestion?: (
		params: unknown,
		context: InputContext,
	) => Promise<JsonObject>;
	readonly signal?: AbortSignal;
}

export interface RequestOptions {
	readonly signal?: AbortSignal;
	readonly timeoutMs?: number;
	readonly onProgress?: (progress: ProgressNotification) => void;
	readonly callId?: string;
}

export class McpConnection {
	readonly server: string;
	readonly #options: ConnectOptions;
	readonly #capabilities: ClientCapabilities;
	readonly #listeners = new Map<string, Set<(params: unknown) => void>>();
	readonly #closed = new AbortController();
	readonly #waiting = new Map<
		AbortSignal,
		{ readonly deadline: Deadline; readonly callId: string | undefined }
	>();
	/** The arguments that also go into request headers, once the server's tools and events are listed. */
	readonly #bindings = {
		tools: new Map<string, readonly HeaderBinding[]>(),
		events: new Map<string, readonly HeaderBinding[]>(),
	};
	#current: Session | undefined;
	#renewing: Promise<void> | undefined;

	private constructor(options: ConnectOptions) {
		this.server = options.server;
		this.#options = options;
		this.#capabilities = {
			...(options.answerInput || options.answerQuestion
				? { elicitation: { form: {}, url: {} } }
				: {}),
			extensions: {
				...(options.apps
					? { [APPS_EXTENSION]: { mimeTypes: [APP_MIME_TYPE] } }
					: {}),
				[TASKS_EXTENSION]: {},
				[SKILLS_EXTENSION]: {},
				[EVENTS_EXTENSION]: {},
			},
		};
	}

	static async open(options: ConnectOptions): Promise<McpConnection> {
		const connection = new McpConnection(options);
		const abort = () => connection.#closed.abort();
		options.signal?.addEventListener("abort", abort, { once: true });
		try {
			options.signal?.throwIfAborted();
			await connection.#connect();
			options.signal?.throwIfAborted();
			return connection;
		} catch (error) {
			await connection.close();
			throw error;
		} finally {
			options.signal?.removeEventListener("abort", abort);
		}
	}

	/** For the parts that work the client themselves. A renewed session replaces it. */
	get session(): Session {
		if (!this.#current) throw new McpConnectionClosedError();
		return this.#current;
	}
	get serverInfo(): Implementation | undefined {
		return this.session.client.serverInfo;
	}
	get capabilities(): ServerCapabilities {
		return this.session.client.serverCapabilities ?? {};
	}
	get instructions(): string | undefined {
		return this.session.client.instructions?.trim() || undefined;
	}
	get protocolVersion(): string | undefined {
		return this.session.client.protocolVersion;
	}
	get stateless(): boolean {
		return this.protocolVersion === STATELESS_PROTOCOL_VERSION;
	}
	get overHttp(): boolean {
		return this.session.tap.sendsHeaders;
	}
	/** Aborted once the connection is gone, closed here or by the server. */
	get closed(): AbortSignal {
		return this.#closed.signal;
	}

	/** The server's settings for an extension it offers on this connection. */
	extension(id: string): JsonObject | undefined {
		const settings = this.capabilities.extensions?.[id];
		return this.stateless && isObject(settings) ? settings : undefined;
	}

	onNotification(method: string, listener: (params: unknown) => void) {
		const listeners = this.#listeners.get(method) ?? new Set();
		if (listeners.size === 0) {
			this.#listeners.set(method, listeners);
			if (this.#current) this.#forward(this.#current.client, method);
		}
		listeners.add(listener);
		return () => void listeners.delete(listener);
	}

	async close(): Promise<void> {
		this.#closed.abort();
		await this.#current?.client.close().catch(() => undefined);
	}

	request(
		method: string,
		params: JsonObject,
		options: RequestOptions = {},
	): Promise<JsonObject> {
		return this.run(options, async ({ client }, limited) => {
			const result = await client.request(method, params, limited);
			if (!isObject(result))
				throw new Error(`The server sent an invalid ${method} result`);
			return result;
		});
	}

	/** Every item of a paginated list. */
	async list(
		method: string,
		key: string,
		options: RequestOptions = {},
	): Promise<unknown[]> {
		const items: unknown[] = [];
		const cursors = new Set<string>();
		let cursor: string | undefined;
		do {
			const page = await this.request(
				method,
				cursor === undefined ? {} : { cursor },
				options,
			);
			const entries = page[key];
			if (!Array.isArray(entries))
				throw new Error(`The server sent an invalid ${method} result`);
			items.push(...entries);
			const next = page["nextCursor"];
			cursor = typeof next === "string" && next !== "" ? next : undefined;
			if (cursor !== undefined && cursors.has(cursor))
				throw new Error(`The server repeats a page of ${method}`);
			if (cursor !== undefined) cursors.add(cursor);
		} while (cursor !== undefined);
		return items;
	}

	async listTools(options: RequestOptions = {}): Promise<Tool[]> {
		if (!this.capabilities.tools) return [];
		const tools = await this.run(options, ({ client }, limited) =>
			client.listTools(limited),
		);
		if (this.stateless && this.overHttp) this.bindHeaders("tools", tools);
		return tools;
	}

	/** Takes the header annotations of what the server listed. Answers the names whose annotations are invalid. */
	bindHeaders(
		of: "tools" | "events",
		listed: readonly {
			readonly name: string;
			readonly inputSchema: JsonObject;
		}[],
	): ReadonlySet<string> {
		const bindings = this.#bindings[of];
		bindings.clear();
		const invalid = new Set<string>();
		for (const { inputSchema, name } of listed) {
			const found = headerBindings(inputSchema);
			if (found) bindings.set(name, found);
			else invalid.add(name);
		}
		return invalid;
	}

	/** The response to an input request, answered by the person. */
	async answerInput(
		method: string,
		params: unknown,
		context: InputContext,
	): Promise<JsonObject> {
		if (method === "roots/list" && this.#options.roots)
			return { roots: [...this.#options.roots] };
		if (method !== "elicitation/create")
			throw new Error(`The server asked for ${method}, which isn't supported`);
		const { answerInput, answerQuestion } = this.#options;
		if (answerQuestion) return answerQuestion(params, context);
		const request = readInputRequest(this.server, params);
		return inputResponse(
			request,
			answerInput ? await answerInput(request, context) : { action: "cancel" },
		);
	}

	/** Sends a request on the current session, within its time limit. */
	async run<T>(
		options: RequestOptions,
		run: (
			session: Session,
			limited: {
				signal: AbortSignal;
				timeoutMs: number;
				onProgress?: (progress: ProgressNotification) => void;
			},
		) => Promise<T>,
	): Promise<T> {
		const deadline = new Deadline(
			options.timeoutMs ?? this.#options.timeoutMs,
			options.signal,
		);
		const { onProgress } = options;
		this.#waiting.set(deadline.signal, { deadline, callId: options.callId });
		try {
			for (let renewed = false; ; renewed = true) {
				const session = this.session;
				try {
					return await run(session, {
						signal: deadline.signal,
						timeoutMs: Number.POSITIVE_INFINITY,
						...(onProgress
							? {
									onProgress: (progress) => {
										deadline.restart();
										onProgress(progress);
									},
								}
							: {}),
					});
				} catch (error) {
					// The server forgot the session, so it ran nothing.
					if (renewed || !(error instanceof McpSessionExpiredError))
						throw error;
					await this.#renew(session);
				}
			}
		} catch (error) {
			if (deadline.expired && !options.signal?.aborted)
				throw new McpTimeoutError(options.timeoutMs ?? this.#options.timeoutMs);
			throw error;
		} finally {
			deadline.end();
			this.#waiting.delete(deadline.signal);
		}
	}

	#renew(expired: Session): Promise<void> {
		if (this.#current !== expired) return Promise.resolve();
		this.#renewing ??= this.#connect().finally(() => {
			this.#renewing = undefined;
		});
		return this.#renewing;
	}

	async #connect(): Promise<void> {
		let transport: McpTransport | undefined;
		const open = () => {
			const fetch = withRoutingHeaders(
				this.#options.fetch ?? globalThis.fetch,
				this.#bindings,
			);
			transport = this.#options.transport(fetch);
			return new RequestTap(transport);
		};
		let session: Session;
		try {
			session = await openSession({
				...this.#options,
				capabilities: this.#capabilities,
				open,
				onQuestion: (params, signal) => this.#answerDuring(params, signal),
				signal: this.#closed.signal,
			});
		} catch (error) {
			const stderr =
				transport && "stderr" in transport ? transport.stderr : undefined;
			if (typeof stderr !== "string" || !stderr.trim()) throw error;
			throw new Error(
				`${error instanceof Error ? error.message : String(error)}\n${stderr.trim().slice(-STDERR_TAIL_CHARS)}`,
				{ cause: error },
			);
		}
		this.#current = session;
		for (const method of this.#listeners.keys())
			this.#forward(session.client, method);
		session.client.onClose(() => {
			if (this.#current === session) this.#closed.abort();
		});
		if (session.client.connectionState !== "connected")
			throw new McpConnectionClosedError();
	}

	/** An input request of a running request. Earlier revisions don't say which one it belongs to. */
	async #answerDuring(
		params: unknown,
		signal: AbortSignal,
	): Promise<JsonObject> {
		const own = this.#waiting.get(signal);
		const waiting = own ? [own] : [...this.#waiting.values()];
		for (const { deadline } of waiting) deadline.pause();
		try {
			return await this.answerInput("elicitation/create", params, {
				signal,
				...(own?.callId === undefined ? {} : { callId: own.callId }),
			});
		} finally {
			for (const { deadline } of waiting) deadline.resume();
		}
	}

	#forward(client: McpClient, method: string): void {
		client.onNotification(method, (params) => {
			for (const listener of this.#listeners.get(method) ?? [])
				listener(params);
		});
	}
}
