import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	type BoardServerConfig,
	resolvePiBoardServer,
} from "./board/config.js";

export function requireCommsServer(
	ctx: ExtensionContext,
	message?: string,
	hubId?: string,
): BoardServerConfig {
	const server = resolvePiBoardServer(ctx.sessionManager.getCwd(), hubId);
	if (!server)
		throw new Error(
			message ??
				(hubId
					? `Hub "${hubId}" is not configured on this machine. Run \`/board connect\` or \`agent-comms hub add <url>\`, or detach with /board detach.`
					: "Comms server is not configured. Run `/board connect`, `agent-comms setup`, or set board.server in pi-agent-comms.json."),
		);
	return server;
}

async function fetchCommsServerJson<T>(
	server: BoardServerConfig,
	path: string,
	init: RequestInit,
	signal: AbortSignal | undefined,
	label: string,
	timeoutMs: number,
): Promise<T> {
	const headers: Record<string, string> = {};
	if (init.body !== undefined) headers["Content-Type"] = "application/json";
	if (server.token) headers["Authorization"] = `Bearer ${server.token}`;
	const timeout = AbortSignal.timeout(timeoutMs);
	const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
	const response = await fetch(`${server.url}${path}`, {
		...init,
		headers,
		signal: combined,
	});
	const text = await response.text();
	let data: unknown;
	try {
		data = text ? JSON.parse(text) : {};
	} catch {
		throw new Error(`${label} returned non-JSON response (${response.status})`);
	}
	if (!response.ok) {
		const message =
			data &&
			typeof data === "object" &&
			"error" in data &&
			typeof data.error === "string"
				? data.error
				: `${label} error (${response.status})`;
		throw new Error(message);
	}
	return data as T;
}

export function getCommsServerJson<T = Record<string, unknown>>(
	server: BoardServerConfig,
	path: string,
	signal?: AbortSignal,
	label = "Comms server",
	timeoutMs = 15_000,
): Promise<T> {
	return fetchCommsServerJson<T>(
		server,
		path,
		{ method: "GET" },
		signal,
		label,
		timeoutMs,
	);
}

export function postCommsServerJson<T = Record<string, unknown>>(
	server: BoardServerConfig,
	path: string,
	body: unknown,
	signal?: AbortSignal,
	label = "Comms server",
	timeoutMs = 30_000,
): Promise<T> {
	return fetchCommsServerJson<T>(
		server,
		path,
		{ method: "POST", body: JSON.stringify(body) },
		signal,
		label,
		timeoutMs,
	);
}
