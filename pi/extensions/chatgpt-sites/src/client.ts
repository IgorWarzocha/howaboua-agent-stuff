const ENDPOINT = "https://chatgpt.com/backend-api/wham/apps";
const CONNECTOR_ID = "connector_20205bf7d4e99a89d7154bb849718324";
const RETRYABLE_SESSION_ERROR = Symbol("retryableSessionError");

export interface SitesAuth {
	token: string;
	accountId: string;
}

export interface JsonSchema {
	[key: string]: unknown;
	properties?: Record<string, unknown>;
	required?: string[];
}

export interface SitesClientOptions {
	fetchImpl?: typeof fetch;
	authProvider: () => Promise<SitesAuth>;
	initialAuth?: SitesAuth | undefined;
	onAuth?: ((auth: SitesAuth) => void) | undefined;
	signal?: AbortSignal | undefined;
}

interface SitesTool {
	name: string;
	inputSchema?: JsonSchema;
	_meta: Record<string, unknown>;
}

interface Recovery {
	code?: string;
	saved_version_id?: string;
}

export class SitesOperationUnavailable extends Error {
	constructor() {
		super("Sites action unavailable for this account");
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isJsonSchema(value: unknown): value is JsonSchema {
	return (
		isRecord(value) &&
		(value["properties"] === undefined || isRecord(value["properties"])) &&
		(value["required"] === undefined ||
			(Array.isArray(value["required"]) &&
				value["required"].every((key: unknown) => typeof key === "string")))
	);
}

export class SitesClient {
	private fetchImpl: typeof fetch;
	private authProvider: SitesClientOptions["authProvider"];
	private pendingAuth: SitesAuth | undefined;
	private onAuth: SitesClientOptions["onAuth"];
	private signal: AbortSignal | undefined;
	private requestId: number;
	private tools: SitesTool[] | undefined;
	private headers: Record<string, string> | undefined;
	private initialized: boolean;
	private initPromise: Promise<void> | undefined;
	private toolsPromise: Promise<SitesTool[]> | undefined;
	private generation: number;

	constructor({
		fetchImpl = fetch,
		authProvider,
		initialAuth,
		onAuth,
		signal,
	}: SitesClientOptions) {
		this.fetchImpl = fetchImpl;
		this.authProvider = authProvider;
		this.pendingAuth = initialAuth;
		this.onAuth = onAuth;
		this.signal = signal;
		this.requestId = 0;
		this.tools = undefined;
		this.headers = undefined;
		this.initialized = false;
		this.initPromise = undefined;
		this.toolsPromise = undefined;
		this.generation = 0;
	}

	reset() {
		this.generation += 1;
		this.headers = undefined;
		this.tools = undefined;
		this.initialized = false;
		this.initPromise = undefined;
		this.toolsPromise = undefined;
		this.pendingAuth = undefined;
	}

	private resetIfGeneration(generation: number) {
		if (this.generation === generation) {
			this.reset();
		}
	}

	private async withReinitRetry<T>(
		operation: () => Promise<T>,
		signal?: AbortSignal,
	): Promise<T> {
		const generation = this.generation;
		const hadSession = this.initialized;
		try {
			return await operation();
		} catch (error) {
			if (
				!hadSession ||
				signal?.aborted ||
				this.signal?.aborted ||
				!isRetryableSessionError(error)
			) {
				throw error;
			}
			this.resetIfGeneration(generation);
			return await operation();
		}
	}

	async initialize(signal?: AbortSignal) {
		if (this.initialized) return;
		if (!this.initPromise) {
			const generation = this.generation;
			const run: Promise<void> = (async () => {
				try {
					const auth = this.pendingAuth ?? (await this.authProvider());
					this.pendingAuth = undefined;
					this.onAuth?.(auth);
					const headers: Record<string, string> = {
						authorization: `Bearer ${auth.token}`,
						"chatgpt-account-id": auth.accountId,
						"x-openai-product-sku": "codex",
						originator: "pi",
						accept: "application/json, text/event-stream",
						"content-type": "application/json",
					};
					this.headers = headers;
					const initialized = await this.rpc("initialize", {
						protocolVersion: "2025-03-26",
						capabilities: {},
						clientInfo: { name: "pi-chatgpt-sites", version: "0.1.0" },
					});
					headers["mcp-protocol-version"] =
						isRecord(initialized) &&
						typeof initialized["protocolVersion"] === "string"
							? initialized["protocolVersion"]
							: "2025-03-26";
					await this.rpc(
						"notifications/initialized",
						{},
						{ notification: true },
					);
					if (this.generation === generation) {
						this.initialized = true;
					}
				} catch (error) {
					if (this.generation === generation) {
						this.headers = undefined;
						this.initialized = false;
					}
					throw error;
				} finally {
					if (this.generation === generation) {
						this.initPromise = undefined;
					}
				}
			})();
			this.initPromise = run;
		}
		await raceSignal(this.initPromise, signal ?? this.signal);
	}

	private async listSitesToolsOnce(signal?: AbortSignal): Promise<SitesTool[]> {
		if (this.tools) return this.tools;
		if (!this.toolsPromise) {
			const generation = this.generation;
			const run: Promise<SitesTool[]> = (async () => {
				try {
					await this.initialize();
					const response = await this.rpc("tools/list", {});
					const tools: unknown[] =
						isRecord(response) && Array.isArray(response["tools"])
							? response["tools"]
							: [];
					const filtered = tools.filter((tool) => isSitesTool(tool));
					if (filtered.length === 0) {
						throw new Error("Sites is unavailable for this ChatGPT account");
					}
					if (this.generation === generation) {
						this.tools = filtered;
					}
					return filtered;
				} finally {
					if (this.generation === generation) {
						this.toolsPromise = undefined;
					}
				}
			})();
			this.toolsPromise = run;
		}
		return await raceSignal(this.toolsPromise, signal ?? this.signal);
	}

	async listSitesTools(signal?: AbortSignal) {
		return await this.withReinitRetry(
			() => this.listSitesToolsOnce(signal),
			signal,
		);
	}

	async schema(toolSuffix: string, signal?: AbortSignal) {
		const tool = await this.findTool(toolSuffix, signal);
		return tool.inputSchema;
	}

	async call(toolSuffix: string, args: unknown, signal?: AbortSignal) {
		const response = await this.withReinitRetry(async () => {
			const tool = await this.findToolOnce(toolSuffix, signal);
			return this.rpc(
				"tools/call",
				{
					name: tool.name,
					arguments: args,
				},
				{ signal },
			);
		}, signal);
		// A tool error can follow a successful write. Never replay it as session expiry.
		return decodeToolResult(response);
	}

	private async findToolOnce(toolSuffix: string, signal?: AbortSignal) {
		const expected = `sites_${toolSuffix}`.toLowerCase();
		const tools = await this.listSitesToolsOnce(signal);
		const tool = tools.find((candidate) => {
			const names = [candidate.name, candidate._meta["resource_name"]]
				.filter((value) => typeof value === "string")
				.map(normalizeToolName);
			return names.includes(expected);
		});
		if (!tool) throw new SitesOperationUnavailable();
		return tool;
	}

	async findTool(toolSuffix: string, signal?: AbortSignal) {
		return await this.withReinitRetry(
			() => this.findToolOnce(toolSuffix, signal),
			signal,
		);
	}

	async rpc(
		method: string,
		params: unknown,
		{
			notification = false,
			signal,
		}: { notification?: boolean; signal?: AbortSignal | undefined } = {},
	): Promise<unknown> {
		const payload: {
			jsonrpc: string;
			method: string;
			params: unknown;
			id?: number;
		} = { jsonrpc: "2.0", method, params };
		if (!notification) payload.id = ++this.requestId;
		const signals: AbortSignal[] = [AbortSignal.timeout(45_000)];
		if (this.signal) signals.push(this.signal);
		if (signal && signal !== this.signal) signals.push(signal);
		const effectiveSignal: AbortSignal =
			signals.length === 1 ? signals[0]! : AbortSignal.any(signals);
		const response = await this.fetchImpl(ENDPOINT, {
			method: "POST",
			...(this.headers ? { headers: this.headers } : {}),
			body: JSON.stringify(payload),
			signal: effectiveSignal,
		});
		const sessionId = response.headers.get("mcp-session-id");
		if (sessionId && this.headers) this.headers["mcp-session-id"] = sessionId;
		const body = await readCappedBody(response);
		if (response.status === 401 || response.status === 403) {
			const message =
				response.status === 401
					? "Sites rejected login. Ask the user to renew it with /login openai-codex (legacy OpenAI Codex)."
					: "Sites access denied (HTTP 403). Ask the user to check account access and any network or browser challenge.";
			throw Object.assign(new Error(message), {
				code: "sites_access_denied",
				status: response.status,
				[RETRYABLE_SESSION_ERROR]: true,
			});
		}
		if (notification && response.ok && !body) return undefined;
		let result: unknown;
		try {
			result = parseRpcBody(body, response.headers.get("content-type"));
		} catch (error) {
			if (!response.ok) {
				throw backendError(response.status, body);
			}
			throw error;
		}
		const envelope = isRecord(result) ? result : undefined;
		if (!response.ok || envelope?.["error"]) {
			throw backendError(
				response.status,
				envelope?.["error"] ?? result ?? body,
			);
		}
		return envelope?.["result"];
	}
}

function isSitesTool(tool: unknown): tool is SitesTool {
	return (
		isRecord(tool) &&
		typeof tool["name"] === "string" &&
		isRecord(tool["_meta"]) &&
		tool["_meta"]["connector_id"] === CONNECTOR_ID &&
		(tool["inputSchema"] === undefined || isJsonSchema(tool["inputSchema"]))
	);
}

function normalizeToolName(name: string) {
	return name.toLowerCase().replaceAll(".", "_");
}

function parseRpcBody(body: string, contentType: string | null = ""): unknown {
	if (contentType?.includes("text/event-stream")) {
		const messages = body
			.split(/\r?\n/)
			.filter((line) => line.startsWith("data:"))
			.map((line) => line.slice(5).trim())
			.filter((line) => line && line !== "[DONE]");
		if (messages.length === 0)
			throw new Error("Sites returned an empty response");
		return JSON.parse(messages.at(-1) ?? "");
	}
	try {
		return JSON.parse(body);
	} catch {
		throw new Error("Sites returned an unreadable response");
	}
}

async function readCappedBody(response: Response, maxBytes = 4 * 1024 * 1024) {
	if (!response.body) return "";
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			total += value.byteLength;
			if (total > maxBytes) {
				await reader.cancel();
				throw new Error("Sites response exceeded 4 MiB. Narrow the request.");
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}
	return Buffer.concat(
		chunks.map((chunk) => Buffer.from(chunk)),
		total,
	).toString("utf8");
}

function decodeToolResult(result: unknown): unknown {
	const envelope = isRecord(result) ? result : undefined;
	if (envelope?.["isError"]) throw backendError(200, result);
	if (envelope?.["structuredContent"] !== undefined)
		return envelope["structuredContent"];
	const texts: unknown[] = Array.isArray(envelope?.["content"])
		? envelope["content"]
				.filter((item: unknown) => isRecord(item) && item["type"] === "text")
				.map((item: Record<string, unknown>) => item["text"])
		: [];
	if (texts.length === 1) {
		try {
			return JSON.parse(String(texts[0]));
		} catch {
			return { message: texts[0] };
		}
	}
	return texts.length > 0 ? { messages: texts } : result;
}

function backendError(status: number, payload: unknown) {
	const serialized = safeStringify(payload);
	const terms = serialized.match(
		/sites_publication_terms_required:\s*(https?:\/\/[^\s"}]+)/i,
	);
	const recovery = errorRecovery(payload);
	if (
		serialized.includes(
			"The published Site does not declare an MCP server. Enable MCP and republish it.",
		)
	) {
		return new Error(
			"Published Site exposes no MCP. Publish a version with an MCP server before requesting a connection.",
		);
	}
	if (status === 404 && serialized.includes("Action not found")) {
		return new SitesOperationUnavailable();
	}
	const message = terms
		? "Ask the user to accept the Sites publication terms before retrying."
		: recovery.saved_version_id
			? "Version saved but deployment failed. Resolve the cause, then pass saved_version_id as version_id to deployment.deploy."
			: recovery.code === "site_not_owner_only"
				? "Call site.get to check who has access. Do not switch to shared deployment or change access."
				: `Sites request failed${status ? ` (HTTP ${status})` : ""}`;
	return Object.assign(new Error(message), {
		code: terms ? "terms_required" : recovery.code || "backend_error",
		status,
		termsUrl: terms?.[1],
		details: recovery.saved_version_id
			? { saved_version_id: recovery.saved_version_id }
			: undefined,
		topic: recovery.saved_version_id
			? "deployment"
			: recovery.code
				? "access"
				: undefined,
		...(!recovery.saved_version_id && isStaleSessionPayload(status, serialized)
			? { [RETRYABLE_SESSION_ERROR]: true }
			: undefined),
	});
}

function isRetryableSessionError(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		(error as Record<PropertyKey, unknown>)[RETRYABLE_SESSION_ERROR] === true
	);
}

function isStaleSessionPayload(status: number, serialized: string): boolean {
	if (status === 404 || status === 410) return true;
	const lower = serialized.toLowerCase();
	return (
		lower.includes("mcp-session-id") ||
		lower.includes("session not found") ||
		lower.includes("invalid session") ||
		lower.includes("session expired") ||
		lower.includes("unknown session") ||
		lower.includes("server not initialized") ||
		lower.includes("session not initialized") ||
		/(?:^|")not initialized[.!]?(?:"|$)/.test(lower)
	);
}

function raceSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
	if (!signal) return promise;
	if (signal.aborted) {
		return Promise.reject(
			signal.reason instanceof Error
				? signal.reason
				: new DOMException("The operation was aborted.", "AbortError"),
		);
	}
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => {
			reject(
				signal.reason instanceof Error
					? signal.reason
					: new DOMException("The operation was aborted.", "AbortError"),
			);
		};
		signal.addEventListener("abort", onAbort, { once: true });
		promise.then(
			(value) => {
				signal.removeEventListener("abort", onAbort);
				resolve(value);
			},
			(error) => {
				signal.removeEventListener("abort", onAbort);
				reject(error);
			},
		);
	});
}

// Keep partial-save recovery from JSON error envelopes, never arbitrary server prose.
function errorRecovery(payload: unknown, depth = 0): Recovery {
	if (depth > 8 || payload == null) return {};
	if (typeof payload === "string") {
		try {
			return errorRecovery(JSON.parse(payload), depth + 1);
		} catch {
			return {};
		}
	}
	if (typeof payload !== "object") return {};
	const found: Recovery = {};
	const code: unknown = "code" in payload ? payload.code : undefined;
	const savedVersionId: unknown =
		"saved_version_id" in payload ? payload.saved_version_id : undefined;
	if (code === "site_not_owner_only") found.code = code;
	if (typeof savedVersionId === "string" && savedVersionId) {
		found.saved_version_id = savedVersionId;
	}
	for (const value of Object.values(payload)) {
		const nested = errorRecovery(value, depth + 1);
		if (!found.code && nested.code) found.code = nested.code;
		if (!found.saved_version_id && nested.saved_version_id)
			found.saved_version_id = nested.saved_version_id;
	}
	return found;
}

function safeStringify(value: unknown): string {
	try {
		return typeof value === "string"
			? value
			: (JSON.stringify(value) ?? String(value));
	} catch {
		return String(value);
	}
}
