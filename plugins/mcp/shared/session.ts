// Finds out which protocol revision a server speaks and opens a client for it, the stateless one first.
import type {
	ClientCapabilities,
	McpProtocolMode,
} from "@earendil-works/pi-mcp";
import {
	McpClient,
	McpError,
	McpHttpError,
	McpTimeoutError,
	STATELESS_PROTOCOL_VERSION,
} from "../mcp-client.ts";
import type { ConnectOptions } from "./connection.ts";
import { isObject, type JsonObject, pause } from "./protocol.ts";
import { RequestTap } from "./request-tap.ts";

/** How long a server may take to say whether it speaks the stateless revision. */
const DISCOVER_TIMEOUT_MS = 10_000;
const CONNECT_RETRY_DELAYS_MS = [250, 1_000];
export const HEADER_MISMATCH = -32020;

export interface Session {
	readonly client: McpClient;
	readonly tap: RequestTap;
}

export interface SessionOptions extends Pick<
	ConnectOptions,
	"client" | "logLevel" | "protocol" | "roots" | "timeoutMs"
> {
	readonly capabilities: ClientCapabilities;
	/** A new transport for each attempt. */
	readonly open: () => RequestTap;
	readonly onQuestion: (
		params: unknown,
		signal: AbortSignal,
	) => Promise<JsonObject>;
	readonly signal: AbortSignal;
}

const isTransient = (error: unknown) =>
	error instanceof McpHttpError
		? error.status === 408 ||
			error.status === 429 ||
			(error.status >= 500 && error.status !== 501)
		: error instanceof TypeError;

/** Whether a failed `server/discover` over HTTP shows a server of an earlier revision. */
function answersAsLegacy(error: unknown): boolean {
	if (error instanceof McpError) {
		if (error.code === HEADER_MISMATCH || error.code === -32021) return false;
		if (error.code !== -32022) return true;
		const supported = isObject(error.data) ? error.data["supported"] : [];
		return (
			Array.isArray(supported) &&
			supported.some((version) => version !== STATELESS_PROTOCOL_VERSION)
		);
	}
	if (error instanceof McpHttpError)
		return !isTransient(error) && error.status !== 401 && error.status !== 403;
	return error instanceof McpTimeoutError;
}

/** Asks a program for its revision. It may exit when it doesn't know the question. */
async function probeProgram(
	tap: RequestTap,
	meta: JsonObject,
	signal: AbortSignal,
): Promise<"stateless" | "legacy" | "exited"> {
	const id = "discover";
	const answer = Promise.withResolvers<"stateless" | "legacy" | "exited">();
	const stops = [
		tap.onMessage((message) => {
			if (!("id" in message) || message.id !== id || "method" in message)
				return;
			const versions =
				"result" in message && isObject(message.result)
					? message.result["supportedVersions"]
					: "error" in message && isObject(message.error.data)
						? message.error.data["supported"]
						: undefined;
			answer.resolve(
				Array.isArray(versions) && versions.includes(STATELESS_PROTOCOL_VERSION)
					? "stateless"
					: "legacy",
			);
		}),
		tap.onClose(() => answer.resolve("exited")),
	];
	try {
		await tap.start();
		await tap.send({
			jsonrpc: "2.0",
			id,
			method: "server/discover",
			params: { _meta: meta },
		});
		return await Promise.race([
			answer.promise,
			pause(DISCOVER_TIMEOUT_MS, signal).then(() => "legacy" as const),
		]);
	} finally {
		for (const stop of stops) stop();
	}
}

export async function openSession(options: SessionOptions): Promise<Session> {
	const { capabilities, client, open, protocol, signal } = options;
	if (protocol === STATELESS_PROTOCOL_VERSION)
		return connect(options, open, STATELESS_PROTOCOL_VERSION);
	let tap = open();
	if (tap.sendsHeaders) {
		try {
			return await connect(
				options,
				open,
				STATELESS_PROTOCOL_VERSION,
				DISCOVER_TIMEOUT_MS,
			);
		} catch (error) {
			if (!answersAsLegacy(error)) throw error;
		}
		return connect(options, open, "auto");
	}
	try {
		const revision = await probeProgram(
			tap,
			{
				"io.modelcontextprotocol/protocolVersion": STATELESS_PROTOCOL_VERSION,
				"io.modelcontextprotocol/clientInfo": client,
				"io.modelcontextprotocol/clientCapabilities": capabilities,
			},
			signal,
		);
		if (revision === "exited") tap = open();
		return await connect(
			options,
			() => tap,
			revision === "stateless" ? STATELESS_PROTOCOL_VERSION : "auto",
		);
	} catch (error) {
		await tap.close().catch(() => undefined);
		throw error;
	}
}

async function connect(
	options: SessionOptions,
	open: () => RequestTap,
	protocol: McpProtocolMode,
	limitMs = Number.POSITIVE_INFINITY,
): Promise<Session> {
	const { capabilities, logLevel, onQuestion, roots, signal, timeoutMs } =
		options;
	for (let attempt = 0; ; attempt++) {
		signal.throwIfAborted();
		const tap = open();
		const client = new McpClient({
			...options.client,
			protocol,
			capabilities,
			requestTimeoutMs: timeoutMs,
			connectTimeoutMs: Math.min(timeoutMs, limitMs),
			...(logLevel ? { logLevel } : {}),
			...(roots ? { roots } : {}),
		});
		client.setRequestHandler("elicitation/create", (params, asked) =>
			onQuestion(params, asked.signal),
		);
		const abort = () => void client.close().catch(() => undefined);
		signal.addEventListener("abort", abort, { once: true });
		try {
			await client.connect(tap);
			return { client, tap };
		} catch (error) {
			const delay = CONNECT_RETRY_DELAYS_MS[attempt];
			if (!tap.sendsHeaders || delay === undefined || !isTransient(error))
				throw error;
			await pause(delay, signal);
		} finally {
			signal.removeEventListener("abort", abort);
		}
	}
}
