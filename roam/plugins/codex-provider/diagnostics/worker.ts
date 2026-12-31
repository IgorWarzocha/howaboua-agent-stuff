import { type Provider, untilAborted } from "@earendil-works/pi-roam/v1";
import {
	conversationKey,
	type ConversationKey,
} from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	type ConversationId,
} from "@earendil-works/pi-roam/v1/worker";
import type { RoamFacetHost } from "../plugin.ts";
import {
	type TransportDiagnostics,
	isWebSocketSseFallbackActive,
} from "../shared/codex-transport.js";
import type { ResponsesMode } from "../contract.ts";
import { type CacheDiagnostics, DiagnosticSession } from "./contract.ts";

type Stream = ReturnType<Provider["stream"]>;
type ResponseMessage = Awaited<ReturnType<Stream["result"]>>;
type Options = Parameters<Provider["stream"]>[2];
const MAX_CONVERSATIONS = 256;
const LOG_ROWS = 100;

// Never serialise a provider object, including its diagnostics or headers. Even
// fields typed as numbers can originate in untrusted response JSON.
function count(value: number) {
	return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function summary(
	message: ResponseMessage,
	route: ResponsesMode,
	http: number[],
	started: number,
	logging: boolean,
	observed: TransportDiagnostics | undefined,
	cacheSessionId: string | undefined,
) {
	const input = count(message.usage.input);
	const cached = count(message.usage.cacheRead);
	const written = count(message.usage.cacheWrite);
	const output = count(message.usage.output);
	const fallback =
		observed?.fallback ||
		(route === "codex" &&
			message.diagnostics?.some(
				(d) =>
					d.type === "provider_transport_failure" &&
					d.details?.["fallbackTransport"] === "sse",
			));
	const transport = fallback
		? "WS → SSE"
		: observed?.websocket
			? "WS"
			: observed?.sse || http.length
				? "SSE"
				: undefined;
	const result =
		message.stopReason === "error"
			? "error"
			: message.stopReason === "aborted"
				? "aborted"
				: cached
					? "HIT"
					: input || written
						? "MISS"
						: "cache unavailable";
	const status = [result, transport].filter(Boolean).join(" • ");
	if (!logging) return { status, line: undefined };
	const ended = performance.now();
	const fields = {
		at: new Date().toISOString(),
		route: route === "direct" ? "direct" : "codex",
		result,
		transport,
		retries: observed?.retries,
		socketReused: observed?.socketReused,
		continuation: observed?.continuation,
		wsFallbackActive: observed && isWebSocketSseFallbackActive(cacheSessionId),
		http,
		input,
		cached,
		written,
		output,
		durationMs: Math.round(ended - started),
	};
	return { status, line: { started, ended, fields } };
}

type LogEntry = NonNullable<ReturnType<typeof summary>["line"]>;
type Report = { status: string; log: string };
const empty = { status: "", log: "" };
export function createDiagnostics(host: RoamFacetHost) {
	const reports = new Map<ConversationKey, Report>();
	const previous = new Map<
		ConversationKey,
		{
			ended: number;
			prompt: number;
			cached: number;
		}
	>();
	const listeners = new Set<
		(key: ConversationKey, report: Report, logOnly: boolean) => void
	>();
	const sessions = new Map<string, ConversationKey>();
	const pending = new WeakMap<
		ResponseMessage,
		{
			sessionId: string | undefined;
			status: string;
			line: LogEntry | "" | undefined;
		}
	>();

	function publish(key: ConversationKey, report: Report, logOnly = false) {
		if (!report.log) previous.delete(key);
		reports.delete(key);
		if (report.status || report.log) reports.set(key, report);
		for (const send of listeners) send(key, report, logOnly);
		if (reports.size > MAX_CONVERSATIONS) {
			const first = reports.keys().next();
			if (!first.done) publish(first.value, empty);
		}
	}

	host.serve(
		DiagnosticSession,
		({ conversation }, _principal, _admitted, self) => {
			const report = self.writable(reports.get(conversation) ?? empty);
			self.onLive(async (ctx) => {
				let hold: ReturnType<typeof setTimeout> | undefined;
				const sync = (
					key: ConversationKey,
					value: Report,
					logOnly: boolean,
				) => {
					if (key !== conversation || ctx.abortSignal?.aborted) return;
					if (logOnly) {
						report.set({ ...report.value, log: value.log });
						return;
					}
					if (value.status.startsWith("MISS")) {
						clearTimeout(hold);
						hold = setTimeout(() => {
							hold = undefined;
							if (!ctx.abortSignal?.aborted)
								report.set(reports.get(key) ?? empty);
						}, 3000);
					} else if (!value.status) {
						clearTimeout(hold);
						hold = undefined;
					}
					report.set(
						hold && !value.status.startsWith("MISS")
							? { ...value, status: report.value.status }
							: value,
					);
				};
				listeners.add(sync);
				try {
					report.set(reports.get(conversation) ?? empty);
					await untilAborted(ctx);
				} finally {
					listeners.delete(sync);
					clearTimeout(hold);
				}
			});
			const current = self.derive([report], ([value]) => value);
			return { report: () => current };
		},
		{ admit: admitBySessionAccess(DiagnosticSession) },
	);

	function append(key: ConversationKey, entry: LogEntry) {
		const { started, ended, fields } = entry;
		const { input, cached, written, result } = fields;
		const prompt = input + cached + written;
		const prior = previous.get(key);
		// Compare only completed, non-overlapping requests. A shorter prompt
		// limits the possible overlap; the difference isn't proof of eviction.
		const usable = result === "HIT" || result === "MISS";
		const comparison =
			usable && prior && prior.ended <= started
				? {
						previousPrompt: prior.prompt,
						previousCached: prior.cached,
						gapMs: Math.round(started - prior.ended),
						prefixDrop: Math.max(0, Math.min(prior.prompt, prompt) - cached),
					}
				: undefined;
		if (usable) previous.set(key, { ended, prompt, cached });
		const line = JSON.stringify({ ...fields, prompt, ...comparison });
		return ((reports.get(key)?.log ?? "") + line + "\n")
			.split("\n")
			.slice(-LOG_ROWS - 1)
			.join("\n");
	}

	return {
		request(level: CacheDiagnostics, route: ResponsesMode, options: Options) {
			if (level === "off")
				return {
					transport: undefined,
					callbacks: {},
					observe: (stream: Stream) => stream,
				};
			const transport: TransportDiagnostics | undefined =
				route === "codex" ? {} : undefined;
			const started = performance.now();
			const http: number[] = [];
			const sessionId = options?.sessionId;
			const callbacks: Pick<NonNullable<Options>, "onResponse"> = {
				onResponse(response, model) {
					if (
						Number.isInteger(response.status) &&
						response.status >= 100 &&
						response.status <= 599
					) {
						if (http.length === 16) http.shift();
						http.push(response.status);
					}
					return options?.onResponse?.(response, model);
				},
			};
			return {
				callbacks,
				transport,
				observe(stream: Stream) {
					// Like Roam's cache warmer, correlate the exact terminal message. Never
					// consume stream events or use the parent's shared cache key for identity.
					void stream.result().then((message) => {
						const { status, line } = summary(
							message,
							route,
							http,
							started,
							level === "status-and-log",
							transport,
							options?.cacheRetention === "none" ? undefined : sessionId,
						);
						const key = sessionId ? sessions.get(sessionId) : undefined;
						if (line && key)
							publish(
								key,
								{
									status: reports.get(key)?.status ?? "",
									log: append(key, line),
								},
								true,
							);
						pending.set(message, {
							sessionId,
							status,
							line: line && key ? "" : line,
						});
					});
					return stream;
				},
			};
		},
		afterResponse(id: ConversationId, message: ResponseMessage) {
			const key = conversationKey(id);
			const next = pending.get(message);
			if (!next) {
				if (reports.has(key)) publish(key, empty);
				return;
			}
			pending.delete(message);
			if (next.sessionId) {
				sessions.delete(next.sessionId);
				sessions.set(next.sessionId, key);
				if (sessions.size > MAX_CONVERSATIONS) {
					const first = sessions.keys().next();
					if (!first.done) sessions.delete(first.value);
				}
			}
			publish(key, {
				status: next.status,
				log:
					next.line === undefined
						? ""
						: next.line
							? append(key, next.line)
							: (reports.get(key)?.log ?? ""),
			});
		},
	};
}
