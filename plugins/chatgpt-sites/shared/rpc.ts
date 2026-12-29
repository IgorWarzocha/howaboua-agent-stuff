import { backendError } from "./connector-result.ts";
import { isRecord } from "./result.ts";

const ENDPOINT = "https://chatgpt.com/backend-api/wham/apps";

export interface SitesAuth {
	token: string;
	accountId: string;
}

export class SitesProtocol {
	requestId = 0;
	readonly headers: Record<string, string> = {};
}

export class SitesRpc {
	private readonly headers: Record<string, string>;
	private readonly fetchImpl: typeof fetch;
	private readonly signal: AbortSignal;
	private readonly login: string;
	readonly protocol: SitesProtocol;

	constructor(
		auth: SitesAuth,
		signal: AbortSignal,
		login: string,
		fetchImpl = fetch,
		protocol = new SitesProtocol(),
	) {
		this.protocol = protocol;
		this.signal = signal;
		this.fetchImpl = fetchImpl;
		this.login = login;
		this.headers = {
			authorization: `Bearer ${auth.token}`,
			"chatgpt-account-id": auth.accountId,
			"x-openai-product-sku": "codex",
			originator: "pi",
			accept: "application/json, text/event-stream",
			"content-type": "application/json",
		};
	}

	async initialize() {
		const initialized = await this.rpc("initialize", {
			protocolVersion: "2025-03-26",
			capabilities: {},
			clientInfo: { name: "pi-chatgpt-sites", version: "0.1.0" },
		});
		this.protocol.headers["mcp-protocol-version"] =
			isRecord(initialized) &&
			typeof initialized["protocolVersion"] === "string"
				? initialized["protocolVersion"]
				: "2025-03-26";
		await this.rpc("notifications/initialized", {});
		return this.rpc("tools/list", {});
	}

	call(name: string, args: unknown, signal?: AbortSignal) {
		return this.rpc("tools/call", { name, arguments: args }, signal);
	}

	private async rpc(
		method: string,
		params: unknown,
		signal?: AbortSignal,
	): Promise<unknown> {
		const notification = method === "notifications/initialized";
		const id = notification ? undefined : ++this.protocol.requestId;
		const body = JSON.stringify({ jsonrpc: "2.0", method, params, id });
		const signals = [this.signal, AbortSignal.timeout(45_000)];
		if (signal) signals.push(signal);
		const effectiveSignal = AbortSignal.any(signals);
		effectiveSignal.throwIfAborted();
		let response: Response;
		let text: string;
		try {
			response = await this.fetchImpl(ENDPOINT, {
				method: "POST",
				headers: { ...this.headers, ...this.protocol.headers },
				body,
				signal: effectiveSignal,
				redirect: "error",
			});
			text = await readCappedBody(response);
		} catch {
			if (method !== "tools/call") effectiveSignal.throwIfAborted();
			throw requestFailure(
				method,
				"Sites request failed or was interrupted",
				"transport_error",
			);
		}

		const result = decodeReply(method, id, response, text, this.login);
		const sessionId = response.headers.get("mcp-session-id");
		if (sessionId) this.protocol.headers["mcp-session-id"] = sessionId;
		return result;
	}
}

function decodeReply(
	method: string,
	id: number | undefined,
	response: Response,
	text: string,
	login: string,
) {
	let result: unknown;
	if (id !== undefined || text) {
		try {
			result = parseRpcBody(text, response.headers.get("content-type"));
		} catch {
			if (!response.ok) throw backendError(response.status, text, login);
			throw requestFailure(
				method,
				"Sites returned an invalid response",
				"protocol_error",
			);
		}
	}
	if (!response.ok) throw backendError(response.status, result ?? text, login);
	const envelope = isRecord(result) ? result : undefined;
	if (
		id !== undefined &&
		(!envelope ||
			envelope["jsonrpc"] !== "2.0" ||
			envelope["id"] !== id ||
			Object.hasOwn(envelope, "error") === Object.hasOwn(envelope, "result") ||
			("error" in envelope && !isRecord(envelope["error"])))
	)
		throw requestFailure(
			method,
			"Sites response did not match the request",
			"protocol_error",
		);
	if (envelope?.["error"])
		throw backendError(response.status, envelope["error"], login);

	return envelope?.["result"];
}

function requestFailure(method: string, message: string, code: string) {
	if (method === "tools/call")
		return Object.assign(
			new Error(
				message +
					"; its outcome is uncertain. Inspect state before another side effect",
			),
			{ code: "outcome_uncertain" },
		);
	return Object.assign(new Error(message), { code });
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
