import {
	VERSION,
	type ExtensionAPI,
	type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { resolveFastModeServiceTier } from "../../adapter/activation/fast-mode.ts";
import { nativeCompactionConfigured } from "../../adapter/provider-policy.ts";
import { rewriteCodexProviderHeaders } from "../../adapter/provider-request.ts";
import type { ProviderState } from "../../adapter/state.ts";
import type { createLazyCodexDiagnostics } from "../../diagnostics/lazy.ts";
import { DEFAULT_WEBSOCKET_CONNECT_TIMEOUT_MS } from "../../providers/openai-codex/constants.ts";
import {
	codexDiagnosticsFailure,
	noThrowCodexDiagnosticsSink,
} from "../../providers/openai-codex/diagnostic-failure.ts";
import {
	buildWebSocketHeaders,
	extractAccountId,
	osInfoReady,
	resolveCodexWebSocketUrl,
} from "../../providers/openai-codex/headers.ts";
import { resolveCodexUserAgent } from "../../providers/openai-codex/user-agent.ts";
import {
	canPreconnectWebSocket,
	preconnectWebSocket,
} from "../../providers/openai-codex/websocket-session-cache.ts";
import { withRemoteCompactionV2Feature } from "../../providers/openai-responses/compaction-v2-feature.ts";

const STARTUP_HANDSHAKE_TTL_MS = 2 * 60_000;

export function createPromptHandshake(
	pi: ExtensionAPI,
	state: ProviderState,
	diagnostics: ReturnType<typeof createLazyCodexDiagnostics>,
) {
	let controller: AbortController | undefined;
	let pending: ReturnType<typeof preconnectWebSocket>;
	let owner: string | undefined;
	let startup: { timeout: number | undefined } | undefined;
	let expiry: ReturnType<typeof setTimeout> | undefined;
	const cancel = () => {
		clearTimeout(expiry);
		controller?.abort();
		controller = undefined;
		pending = undefined;
		owner = undefined;
		startup = undefined;
	};
	const start = async (ctx: ExtensionContext, phase: "startup" | "prompt") => {
		const model = ctx.model;
		const sessionId = ctx.sessionManager.getSessionId();
		const { transport, websocketConnectTimeoutMs } = pi.getSettings();
		const timeout =
			websocketConnectTimeoutMs === "disabled" ? 0 : websocketConnectTimeoutMs;
		if (!model || ctx.signal?.aborted || transport === "sse") return cancel();
		// Keep the private socket through admission. The real request still
		// verifies credentials, route, model and tier before publishing it.
		if (
			phase === "prompt" &&
			startup &&
			startup.timeout === timeout &&
			owner === sessionId &&
			controller &&
			pending
		) {
			startup = undefined;
			ctx.signal?.addEventListener("abort", cancel, {
				once: true,
				signal: controller.signal,
			});
			clearTimeout(expiry);
			expiry = setTimeout(cancel, DEFAULT_WEBSOCKET_CONNECT_TIMEOUT_MS);
			expiry.unref();
			return;
		}
		cancel();
		if (!canPreconnectWebSocket(sessionId)) return;
		controller = new AbortController();
		owner = sessionId;
		if (phase === "startup") startup = { timeout };
		// Pi may fail to prepare the starting messages without emitting agent_settled.
		// Once claimed, only the actual stream's cancellation and timeout apply.
		expiry = setTimeout(
			cancel,
			startup ? STARTUP_HANDSHAKE_TTL_MS : DEFAULT_WEBSOCKET_CONNECT_TIMEOUT_MS,
		);
		expiry.unref();
		const signal = ctx.signal
			? AbortSignal.any([controller.signal, ctx.signal])
			: controller.signal;
		const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
		await osInfoReady;
		if (
			signal.aborted ||
			sessionId !== ctx.sessionManager.getSessionId() ||
			!auth.ok ||
			!auth.apiKey ||
			pi.getSettings().transport === "sse"
		)
			return;
		const accountId = extractAccountId(auth.apiKey);
		const headers = { ...auth.headers };
		rewriteCodexProviderHeaders(headers, ctx, state.config);
		const sink = noThrowCodexDiagnosticsSink(diagnostics.sink({ sessionId }));
		pending = preconnectWebSocket(
			resolveCodexWebSocketUrl(auth.baseUrl || model.baseUrl),
			buildWebSocketHeaders(
				model.headers,
				nativeCompactionConfigured(state.config.compaction)
					? withRemoteCompactionV2Feature(headers)
					: headers,
				accountId,
				auth.apiKey,
				sessionId,
				{
					model: model.id,
					service_tier: resolveFastModeServiceTier(
						state.config.openai.fast,
						model.id,
					),
				},
				resolveCodexUserAgent({ userAgent: "detailed", version: VERSION }),
			),
			sessionId,
			accountId,
			signal,
			timeout,
			auth.env,
			(error) =>
				sink?.({
					type: "failure",
					lane: "prewarm",
					transport: "websocket",
					failure: codexDiagnosticsFailure(error),
				}),
			sink,
		);
	};
	return {
		start(ctx: ExtensionContext, phase: "startup" | "prompt") {
			// Authentication errors belong to the real stream, not admission.
			void start(ctx, phase).catch(() => undefined);
		},
		cancelStartup() {
			if (startup) cancel();
		},
		take(sessionId: string, signal: AbortSignal | undefined) {
			if (startup || owner !== sessionId || !controller) return;
			const handshake = pending;
			if (!handshake || signal?.aborted) {
				// Never delay the real request waiting for a second auth lookup.
				cancel();
				return;
			}
			signal?.addEventListener("abort", cancel, {
				once: true,
				signal: controller.signal,
			});
			clearTimeout(expiry);
			owner = undefined;
			pending = undefined;
			return handshake;
		},
		cancel,
	};
}
