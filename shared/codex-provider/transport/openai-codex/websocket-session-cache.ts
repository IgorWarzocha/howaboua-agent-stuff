import { createHash } from "node:crypto";
import type {
	AcquiredWebSocket,
	CodexDiagnosticsSink,
	ProviderEnv,
	SessionWebSocketCacheEntry,
	WebSocketLike,
} from "./types.ts";
import {
	closeWebSocketSilently,
	connectWebSocket,
	isWebSocketReusable,
	observeWebSocketDiagnostics,
	resolveWebSocketProxyForTarget,
} from "./websocket-connection.ts";
import { clearCanonicalSessions } from "./session-continuity.ts";

type ReleaseOptions = NonNullable<Parameters<AcquiredWebSocket["release"]>[0]>;

const websocketSessionCache = new Map<
	string,
	Map<string, SessionWebSocketCacheEntry>
>();
const websocketPreparations = new Map<string, AbortController>();
const connectingSessions = new Map<string, number>();
const websocketSseFallbackSessions = new Map<string, number>();
const retiringWebSockets = new Map<WebSocketLike, string | undefined>();
// Include session-id in the route identity: callers can change backend affinity.
const CONTINUATION_HEADERS = new Set([
	"openai-beta",
	"thread-id",
	"x-client-request-id",
	// Upgrade-time model/tier hints may differ from later authoritative bodies.
	"x-codex-routing-hint",
	// Each response.create carries current turn metadata, even on a reused socket.
	"x-codex-turn-metadata",
]);

function routeIdentityHeaders(headers: Headers): [string, string][] {
	return [...headers.entries()]
		.filter(([name]) => !CONTINUATION_HEADERS.has(name.toLowerCase()))
		.sort(([left], [right]) => left.localeCompare(right));
}

async function websocketRouteKey(
	url: string,
	headers: Headers,
	accountId: string,
	env: ProviderEnv | undefined,
) {
	const proxy = await resolveWebSocketProxyForTarget(url, env);
	const handshakeIdentity = JSON.stringify([
		accountId,
		new URL(url).href,
		proxy ?? null,
		routeIdentityHeaders(headers),
	]);
	return {
		key: createHash("sha256").update(handshakeIdentity).digest("base64url"),
		proxy: proxy ?? null,
	};
}

export function isWebSocketSseFallbackActive(
	sessionId: string | undefined,
): boolean {
	if (!sessionId) return false;
	const until = websocketSseFallbackSessions.get(sessionId);
	if (until === undefined) return false;
	if (until === Number.POSITIVE_INFINITY || performance.now() < until) {
		return true;
	}
	websocketSseFallbackSessions.delete(sessionId);
	return false;
}

export function recordWebSocketSseFallback(
	sessionId: string | undefined,
	options?: { until?: number | undefined },
): void {
	if (!sessionId) return;
	const existing = websocketSseFallbackSessions.get(sessionId);
	const nextUntil = options?.until ?? Number.POSITIVE_INFINITY;
	if (existing !== undefined && existing >= nextUntil) return;
	websocketSseFallbackSessions.set(sessionId, nextUntil);
}

function closeReleasedWebSocket(
	socket: WebSocketLike,
	sessionId: string | undefined,
	closeAfter?: Promise<void>,
): void {
	if (!closeAfter) {
		closeWebSocketSilently(socket, 1000, "release");
		return;
	}
	// Detach the cancelled lane immediately; its bounded cleanup still belongs to
	// session shutdown, but the next request must acquire a fresh cached socket.
	retiringWebSockets.set(socket, sessionId);
	const close = () => {
		if (retiringWebSockets.delete(socket))
			closeWebSocketSilently(socket, 1000, "release");
	};
	void closeAfter.then(close, close);
}

function abortWebSocketPreparations(sessionId: string | undefined): void {
	const preparations = sessionId
		? [websocketPreparations.get(sessionId)]
		: [...websocketPreparations.values()];
	for (const controller of preparations) controller?.abort();
}

function closeWebSocketSessions(
	sessionId: string | undefined,
	cause = "session_shutdown",
): void {
	for (const [socket, owner] of retiringWebSockets) {
		if (sessionId && owner !== sessionId) continue;
		retiringWebSockets.delete(socket);
		closeWebSocketSilently(socket, 1000, cause);
	}
	abortWebSocketPreparations(sessionId);
	const closeEntry = (entry: SessionWebSocketCacheEntry) => {
		closeWebSocketSilently(entry.socket, 1000, cause);
	};

	if (sessionId) {
		for (const entry of websocketSessionCache.get(sessionId)?.values() ?? [])
			closeEntry(entry);
		websocketSessionCache.delete(sessionId);
		return;
	}

	for (const routeEntries of websocketSessionCache.values()) {
		for (const entry of routeEntries.values()) closeEntry(entry);
	}
	websocketSessionCache.clear();
}

export function resetOpenAICodexWebSocketSessions(sessionId?: string): void {
	closeWebSocketSessions(sessionId, "session_reset");
	clearCanonicalSessions(sessionId);
}

export function resetOpenAICodexWebSocketBranch(sessionId: string): void {
	clearCanonicalSessions(sessionId);
	abortWebSocketPreparations(sessionId);
	const routeEntries = websocketSessionCache.get(sessionId);
	if (!routeEntries) return;
	for (const [routeKey, entry] of routeEntries) {
		entry.continuation = undefined;
		// Only idle sockets can cross branches. An old lease may still settle.
		if (entry.busy || !isWebSocketReusable(entry.socket)) {
			routeEntries.delete(routeKey);
			closeWebSocketSilently(entry.socket, 1000, "branch_reset");
		}
	}
	if (routeEntries.size === 0) websocketSessionCache.delete(sessionId);
}

export function closeOpenAICodexWebSocketSessions(sessionId?: string): void {
	closeWebSocketSessions(sessionId);
	clearCanonicalSessions(sessionId);
	if (sessionId) {
		websocketSseFallbackSessions.delete(sessionId);
		return;
	}
	websocketSseFallbackSessions.clear();
}

export function canPreconnectWebSocket(sessionId: string): boolean {
	return (
		!websocketPreparations.has(sessionId) &&
		!connectingSessions.has(sessionId) &&
		!isWebSocketSseFallbackActive(sessionId) &&
		![...(websocketSessionCache.get(sessionId)?.values() ?? [])].some(
			(entry) => entry.busy || isWebSocketReusable(entry.socket),
		)
	);
}

// A preparation owns only its new socket. Never borrow a cached continuation
// or publish a socket until the real request confirms the handshake route.
export function preconnectWebSocket(
	url: string,
	headers: Headers,
	sessionId: string,
	accountId: string,
	signal: AbortSignal | undefined,
	connectTimeoutMs: number | undefined,
	env: ProviderEnv | undefined,
	onFailure: (error: unknown) => void,
	diagnostics?: CodexDiagnosticsSink,
) {
	if (signal?.aborted || !canPreconnectWebSocket(sessionId)) return;
	const controller = new AbortController();
	websocketPreparations.set(sessionId, controller);
	const combinedSignal = signal
		? AbortSignal.any([signal, controller.signal])
		: controller.signal;
	let entry: SessionWebSocketCacheEntry | undefined;
	let attemptedRoute: string | undefined;
	let failure: { error: unknown } | undefined;
	const release = () => {
		combinedSignal.removeEventListener("abort", release);
		if (websocketPreparations.get(sessionId) === controller)
			websocketPreparations.delete(sessionId);
		if (entry) closeWebSocketSilently(entry.socket, 1000, "release");
		entry = undefined;
	};
	combinedSignal.addEventListener("abort", release, { once: true });
	const operation = (async () => {
		const route = await websocketRouteKey(url, headers, accountId, env);
		attemptedRoute = route.key;
		if (combinedSignal.aborted) return;
		const socket = await connectWebSocket(
			url,
			headers,
			combinedSignal,
			connectTimeoutMs,
			env,
			diagnostics,
			route.proxy,
		);
		entry = { socket, busy: false, createdAtMs: Date.now() };
		if (combinedSignal.aborted) release();
	})().catch((error: unknown) => {
		failure = { error };
		if (!combinedSignal.aborted) onFailure(error);
	});
	return {
		async handoff(
			finalUrl: string,
			finalHeaders: Headers,
			finalAccountId: string,
			finalEnv: ProviderEnv | undefined,
			keep: boolean,
		) {
			try {
				// A new upgrade must match the final model and tier. Once warm,
				// the same socket can serve later requests with different hints.
				if (
					!keep ||
					combinedSignal.aborted ||
					headers.get("x-codex-routing-hint") !==
						finalHeaders.get("x-codex-routing-hint")
				)
					return;
				const finalRoute = await websocketRouteKey(
					finalUrl,
					finalHeaders,
					finalAccountId,
					finalEnv,
				);
				if (attemptedRoute && attemptedRoute !== finalRoute.key) return;
				await operation;
				if (
					combinedSignal.aborted ||
					attemptedRoute !== finalRoute.key ||
					isWebSocketSseFallbackActive(sessionId)
				)
					return;
				if (entry && isWebSocketReusable(entry.socket)) {
					let routes = websocketSessionCache.get(sessionId);
					if (!routes) {
						routes = new Map();
						websocketSessionCache.set(sessionId, routes);
					}
					const existing = routes.get(finalRoute.key);
					if (
						!existing ||
						(!existing.busy && !isWebSocketReusable(existing.socket))
					) {
						routes.set(finalRoute.key, entry);
						entry = undefined;
					}
				}
				return failure;
			} finally {
				controller.abort();
			}
		},
		async close() {
			controller.abort();
			await operation;
		},
	};
}

export async function acquireWebSocket(
	url: string,
	headers: Headers,
	sessionId: string | undefined,
	accountId: string,
	signal: AbortSignal | undefined,
	connectTimeoutMs?: number,
	env?: ProviderEnv,
	diagnostics?: CodexDiagnosticsSink,
): Promise<AcquiredWebSocket> {
	if (!sessionId) {
		const socket = await connectWebSocket(
			url,
			headers,
			signal,
			connectTimeoutMs,
			env,
			diagnostics,
		);
		return {
			socket,
			reused: false,
			socketAgeMs: 0,
			release: ({ closeAfter }: ReleaseOptions = {}) =>
				closeReleasedWebSocket(socket, sessionId, closeAfter),
		};
	}

	const { key: routeKey, proxy } = await websocketRouteKey(
		url,
		headers,
		accountId,
		env,
	);
	if (signal?.aborted) throw new Error("Request was aborted");
	let routeEntries = websocketSessionCache.get(sessionId);
	const cached = routeEntries?.get(routeKey);
	if (cached) {
		if (!cached.busy && isWebSocketReusable(cached.socket)) {
			observeWebSocketDiagnostics(cached.socket, diagnostics);
			cached.busy = true;
			return {
				socket: cached.socket,
				routeKey,
				entry: cached,
				reused: true,
				socketAgeMs: Math.max(0, Date.now() - cached.createdAtMs),
				release: ({ keep, closeAfter }: ReleaseOptions = {}) => {
					if (!keep || !isWebSocketReusable(cached.socket)) {
						closeReleasedWebSocket(cached.socket, sessionId, closeAfter);
						const currentEntries = websocketSessionCache.get(sessionId);
						if (currentEntries?.get(routeKey) === cached)
							currentEntries.delete(routeKey);
						if (currentEntries?.size === 0)
							websocketSessionCache.delete(sessionId);
						return;
					}
					cached.busy = false;
				},
			};
		}

		if (cached.busy) {
			const socket = await connectWebSocket(
				url,
				headers,
				signal,
				connectTimeoutMs,
				env,
				diagnostics,
			);
			return {
				socket,
				routeKey,
				reused: false,
				socketAgeMs: 0,
				release: ({ closeAfter }: ReleaseOptions = {}) =>
					closeReleasedWebSocket(socket, sessionId, closeAfter),
			};
		}

		if (!isWebSocketReusable(cached.socket)) {
			closeWebSocketSilently(cached.socket, 1000, "stale_socket");
			routeEntries?.delete(routeKey);
			if (routeEntries?.size === 0) websocketSessionCache.delete(sessionId);
		}
	}

	abortWebSocketPreparations(sessionId);
	connectingSessions.set(
		sessionId,
		(connectingSessions.get(sessionId) ?? 0) + 1,
	);
	let socket: WebSocketLike;
	try {
		socket = await connectWebSocket(
			url,
			headers,
			signal,
			connectTimeoutMs,
			env,
			diagnostics,
			proxy,
		);
	} finally {
		const remaining = (connectingSessions.get(sessionId) ?? 1) - 1;
		if (remaining) connectingSessions.set(sessionId, remaining);
		else connectingSessions.delete(sessionId);
	}
	if (signal?.aborted) {
		closeWebSocketSilently(socket, 1000, "aborted");
		throw new Error("Request was aborted");
	}
	const entry: SessionWebSocketCacheEntry = {
		socket,
		busy: true,
		createdAtMs: Date.now(),
	};
	routeEntries = websocketSessionCache.get(sessionId);
	if (!routeEntries) {
		routeEntries = new Map();
		websocketSessionCache.set(sessionId, routeEntries);
	}
	routeEntries.set(routeKey, entry);
	return {
		socket,
		routeKey,
		entry,
		reused: false,
		socketAgeMs: 0,
		release: ({ keep, closeAfter }: ReleaseOptions = {}) => {
			if (!keep || !isWebSocketReusable(entry.socket)) {
				closeReleasedWebSocket(entry.socket, sessionId, closeAfter);
				const currentEntries = websocketSessionCache.get(sessionId);
				if (currentEntries?.get(routeKey) === entry)
					currentEntries.delete(routeKey);
				if (currentEntries?.size === 0) websocketSessionCache.delete(sessionId);
				return;
			}
			entry.busy = false;
		},
	};
}
