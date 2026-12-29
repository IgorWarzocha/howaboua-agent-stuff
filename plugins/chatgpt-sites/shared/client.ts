import { createHash } from "node:crypto";
import { SitesRpc, type SitesAuth, type SitesProtocol } from "./rpc.ts";
import {
	decodeToolResult,
	isRetryableSessionError,
	SitesOperationUnavailable,
} from "./connector-result.ts";
import { isRecord } from "./result.ts";

const CONNECTOR_ID = "connector_20205bf7d4e99a89d7154bb849718324";

export interface JsonSchema {
	[key: string]: unknown;
	properties?: Record<string, unknown>;
	required?: string[];
}

interface SitesClientOptions {
	discovery?: SitesDiscoveryCache;
	login: string;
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

interface Session {
	rpc: SitesRpc;
	tools: SitesTool[];
}

// Share completed MCP discovery, never a caller's OAuth headers, signal or pending work.
export interface SitesDiscoveryCache {
	current?: { key: string; protocol: SitesProtocol; tools: SitesTool[] };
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
	private readonly options: Omit<SitesClientOptions, "initialAuth">;
	private readonly lifetime = new AbortController();
	private readonly signal: AbortSignal;
	private session: Promise<Session> | undefined;
	private initialAuth: SitesAuth | undefined;
	private accountId: string | undefined;

	constructor({ initialAuth, ...options }: SitesClientOptions) {
		this.options = options;
		this.initialAuth = initialAuth;
		this.signal = options.signal
			? AbortSignal.any([options.signal, this.lifetime.signal])
			: this.lifetime.signal;
	}

	close() {
		this.lifetime.abort();
		this.session = undefined;
	}

	private async connect(): Promise<Session> {
		const auth = this.initialAuth ?? (await this.options.authProvider());
		this.initialAuth = undefined;
		this.signal.throwIfAborted();
		if (this.accountId !== undefined && auth.accountId !== this.accountId)
			throw new Error(
				"Sites account changed. Check the selected account before retrying.",
			);
		this.accountId = auth.accountId;
		this.options.onAuth?.(auth);
		const cache = this.options.discovery;
		const key =
			cache &&
			createHash("sha256")
				.update(JSON.stringify([auth.accountId, auth.token]))
				.digest("hex");
		const cached = cache?.current;
		const reuse = cached?.key === key ? cached : undefined;
		const rpc = new SitesRpc(
			auth,
			this.signal,
			this.options.login,
			this.options.fetchImpl,
			reuse?.protocol,
		);
		if (reuse) return { rpc, tools: reuse.tools };
		const response = await rpc.initialize();
		const tools: unknown[] =
			isRecord(response) && Array.isArray(response["tools"])
				? response["tools"]
				: [];
		const filtered = tools.filter(isSitesTool);
		if (!filtered.length)
			throw new Error("Sites is unavailable for this ChatGPT account");
		if (cache && key)
			cache.current = { key, protocol: rpc.protocol, tools: filtered };
		return { rpc, tools: filtered };
	}

	private async resolve(suffix: string, signal?: AbortSignal) {
		this.signal.throwIfAborted();
		signal?.throwIfAborted();
		if (!this.session) {
			const pending = this.connect().catch((error: unknown) => {
				if (this.session === pending) this.session = undefined;
				throw error;
			});
			this.session = pending;
		}
		const discovery = this.session;
		const session = await raceSignal(discovery, signal);
		const expected = ("sites_" + suffix).toLowerCase();
		const tool = session.tools.find((candidate) =>
			[candidate.name, candidate._meta["resource_name"]].some(
				(name) =>
					typeof name === "string" && normalizeToolName(name) === expected,
			),
		);
		if (!tool) throw new SitesOperationUnavailable();
		return { rpc: session.rpc, tool, discovery };
	}

	private async withTool<T>(
		suffix: string,
		signal: AbortSignal | undefined,
		use: (tool: SitesTool, rpc: SitesRpc) => T | Promise<T>,
	) {
		let discovery: Promise<Session> | undefined;
		let protocol: SitesProtocol | undefined;
		try {
			const current = await this.resolve(suffix, signal);
			discovery = current.discovery;
			protocol = current.rpc.protocol;
			return await use(current.tool, current.rpc);
		} catch (error) {
			if (
				!isRetryableSessionError(error) ||
				signal?.aborted ||
				this.signal.aborted
			)
				throw error;
			// Concurrent calls may have replaced an expired session already.
			const cache = this.options.discovery;
			if (cache?.current && cache.current.protocol === protocol)
				delete cache.current;
			if (this.session === discovery) this.session = undefined;
			const { rpc, tool } = await this.resolve(suffix, signal);
			return use(tool, rpc);
		}
	}

	schema(suffix: string, signal?: AbortSignal) {
		return this.withTool(suffix, signal, (tool) => tool.inputSchema);
	}

	async call(suffix: string, args: unknown, signal?: AbortSignal) {
		const response = await this.withTool(suffix, signal, (tool, rpc) =>
			rpc.call(tool.name, args, signal),
		);
		// Connector failures can follow a successful save. Never retry decoded results.
		return decodeToolResult(response);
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
