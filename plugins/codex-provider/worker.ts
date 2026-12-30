import {
	beginCodexRun,
	compactCodex,
	refreshCodexCache,
	codexTransport,
	prepareLiteImages,
} from "./shared/codex-transport.js";
import {
	contribute,
	defineFacet,
	type Provider,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import {
	defineExtension,
	GenerationTask,
	LiveDoc,
	WorkerBusy,
	WorkerRuntime,
	createAssistantMessageEventStream,
	hook,
	loadProvider,
	ProviderDoc,
	type ProviderHeaders,
	type Usage,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { codexIdentity } from "./responses/identity.ts";
import { recordingInput } from "./responses/recordings.ts";
import { isAstraAudioModel } from "./shared/codex-audio/inline-audio.ts";
import { PccInlineAudio } from "./shared/roam-pcc/inline-audio.ts";
import {
	AudioInputProviders,
	Recordings,
	type RecordingSource,
} from "./shared/roam-recordings/recordings.ts";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import {
	applyCodexBody,
	applyCodexHeaders,
	type CodexAgentRelationship,
	DEFAULT_OPENAI_OPTIONS,
	decodeFastHeader,
	decodeVerbosity,
	decodeVerbosityScope,
	resolveFastModeServiceTier,
	shouldApplyVerbosity,
	supportsProxyResponsesLite,
	supportsSubscriptionResponsesLite,
} from "./responses/request.ts";
import type {
	CodexVerbosity,
	FastModeConfig,
	FastRules,
	VerbosityScope,
} from "./contract.ts";
import {
	FastModeKind,
	OpenAIResponsesKind,
	type ResponsesMode,
} from "./contract.ts";
import { resolveCodexModelFamily } from "./shared/fast-mode.ts";
import { deferCellAudio, projectToolAudio } from "./responses/tool-audio.ts";
import { createDiagnostics } from "./diagnostics/worker.ts";
import type { CacheDiagnostics } from "./diagnostics/contract.ts";
import { sessionFast } from "./settings/session-fast-worker.ts";
import { installPersistent } from "./persistent/worker.ts";
import { applyDaybreakAccess } from "./daybreak/access.ts";
import { subscriptionModels } from "./responses/subscription-models.ts";
import { cacheKeepalive } from "./cache/keepalive.ts";
import { codexCheckpoints, isSummary } from "./compaction/checkpoint.ts";
import {
	COMPACT_HEADER,
	COMPACTION_HEADER,
	decodeCompaction,
} from "./compaction/policy.ts";
import {
	KEEPALIVE_HEADER,
	type KeepalivePlan,
	keepalivePlan,
	REFRESH_HEADER,
} from "./cache/plan.ts";
import { openaiResponsesPlugin } from "./plugin.ts";
import { customRoutes } from "./responses/custom-routes.ts";

const MAX_RELATIONSHIPS = 256;
const MODE_HEADER = "x-howaboua-openai-mode";
const PROVIDER_HEADER = "x-howaboua-openai-provider";
const DAYBREAK_HEADER = "x-howaboua-openai-daybreak";
const SUBAGENT_HEADER = "x-howaboua-openai-subagent";
const VERBOSITY_HEADER = "x-howaboua-openai-verbosity";
const VERBOSITY_SCOPE_HEADER = "x-howaboua-openai-verbosity-scope";
const FAST_HEADER = "x-howaboua-openai-fast";
const CODEX_FEATURES_HEADER = "x-howaboua-openai-codex-features";
const RESPONSES_LITE_HEADER = "x-howaboua-openai-responses-lite";

type StreamFlags = {
	provider?: string;
	daybreak: boolean | null;
	cacheDiagnostics: CacheDiagnostics;
	mode: ResponsesMode;
	subagentHeadersEnabled: boolean;
	verbosity: CodexVerbosity;
	verbosityScope: VerbosityScope;
	fast: FastModeConfig;
	codexFeatures: boolean;
	proxyResponsesLite: boolean;
	keepalive: string | null | undefined;
	refresh: boolean;
	compaction: ReturnType<typeof decodeCompaction>;
	compact: string | undefined;
	headers: ProviderHeaders | undefined;
};

function readAndStripFlags(headers: ProviderHeaders | undefined): StreamFlags {
	const flags: StreamFlags = {
		daybreak: null,
		keepalive: undefined,
		refresh: false,
		compaction: decodeCompaction(undefined),
		compact: undefined,
		cacheDiagnostics: "off",
		mode: "codex",
		subagentHeadersEnabled: true,
		verbosity: DEFAULT_OPENAI_OPTIONS.verbosity,
		verbosityScope: DEFAULT_OPENAI_OPTIONS.verbosityScope,
		fast: DEFAULT_OPENAI_OPTIONS.fast,
		codexFeatures: DEFAULT_OPENAI_OPTIONS.codexFeatures,
		proxyResponsesLite: DEFAULT_OPENAI_OPTIONS.proxyResponsesLite,
		headers,
	};
	if (!headers) return flags;
	let next: ProviderHeaders | undefined;
	for (const [key, value] of Object.entries(headers)) {
		const lower = key.toLowerCase();
		if (lower === PROVIDER_HEADER) {
			if (value) flags.provider = value;
		} else if (lower === MODE_HEADER) {
			flags.mode = value === "direct" ? "direct" : "codex";
		} else if (lower === "x-howaboua-openai-diagnostics") {
			flags.cacheDiagnostics =
				value === "status" || value === "status-and-log" ? value : "off";
		} else if (lower === KEEPALIVE_HEADER) {
			flags.keepalive = value;
		} else if (lower === COMPACTION_HEADER) {
			flags.compaction = decodeCompaction(value);
		} else if (lower === COMPACT_HEADER) {
			flags.compact = value ?? undefined;
		} else if (lower === REFRESH_HEADER) {
			flags.refresh = value === "1";
		} else if (lower === DAYBREAK_HEADER) {
			flags.daybreak = value === "1" ? true : value === "0" ? false : null;
		} else if (lower === SUBAGENT_HEADER) {
			flags.subagentHeadersEnabled = value !== "0";
		} else if (lower === VERBOSITY_HEADER) {
			flags.verbosity = decodeVerbosity(value);
		} else if (lower === VERBOSITY_SCOPE_HEADER) {
			flags.verbosityScope = decodeVerbosityScope(value);
		} else if (lower === FAST_HEADER) {
			flags.fast = decodeFastHeader(value);
		} else if (lower === CODEX_FEATURES_HEADER) {
			flags.codexFeatures = value === "1";
		} else if (lower === RESPONSES_LITE_HEADER) {
			flags.proxyResponsesLite = value === "1";
		} else if (!lower.startsWith("x-howaboua-openai-")) {
			continue;
		}
		next ??= { ...headers };
		delete next[key];
	}
	flags.headers = next ?? headers;
	return flags;
}

const noUsage = (): Usage => ({
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
});

export default defineFacet((host, self) => {
	type RememberedRelationship = Required<CodexAgentRelationship>;
	const relationshipBySessionId = new Map<string, RememberedRelationship>();

	const rememberRelationship = (
		sessionId: string,
		rel: RememberedRelationship,
	) => {
		if (
			relationshipBySessionId.size >= MAX_RELATIONSHIPS &&
			!relationshipBySessionId.has(sessionId)
		) {
			const oldest = relationshipBySessionId.keys().next();
			if (!oldest.done) relationshipBySessionId.delete(oldest.value);
		}
		relationshipBySessionId.set(sessionId, rel);
	};

	const withSessionFast = sessionFast(host);
	let legacyRules: () => FastRules = () => [];
	const fastRules = () => withSessionFast(legacyRules());
	const { isCodex } = installPersistent(host, self, fastRules);
	thingHarness(self, FastModeKind, (things) => {
		const use = withTicks(things.at(-1)?.ref, "use");
		legacyRules = () => use?.rules.value ?? [];
		return {};
	});
	let harnessNow: () => OpenHarness | undefined = () => undefined;
	const checkpoints = codexCheckpoints({
		isCodex,
		conversation: async (id, ctx) =>
			harnessNow()?.durable.conversation(id, ctx),
	});
	const diagnostics = createDiagnostics(host);
	let images: () => WorkerRuntime["images"] = () => {
		throw new Error("Codex worker is not running");
	};
	const routes = customRoutes(self, () => images());
	/** Each session's keepalive, as its last request was allowed it. */
	const plans = new Map<string, KeepalivePlan>();

	// PCC and Live Voice can each be installed without the other.
	contribute(host, openaiResponsesPlugin.id("inline-audio"), (part) => {
		part.registry(PccInlineAudio);
		part.contribute(PccInlineAudio, {
			kind: OpenAIResponsesKind.name,
			supportsInlineAudio: isAstraAudioModel,
		});
	});
	contribute(host, openaiResponsesPlugin.id("audio-input"), (part) => {
		part.registry(AudioInputProviders);
		part.contribute(AudioInputProviders, {
			kind: OpenAIResponsesKind.name,
			hearsAudio: isAstraAudioModel,
		});
	});
	host.serve(Recordings, {
		compose: (table) => table.map(({ value }) => value),
	});
	let recordingSources: () => readonly RecordingSource[] = () => [];
	const recordings = recordingInput(() => recordingSources());
	contribute(host, openaiResponsesPlugin.id("recordings-reader"), (object) => {
		const sources = object.registry(Recordings);
		recordingSources = () => sources.value ?? [];
	});

	contribute(host, openaiResponsesPlugin.id("worker"), (object) => {
		const settings = object.registry(SessionSettings);
		const runtime = object.registry(WorkerRuntime);
		images = () => runtime.value.images;
		const harness = object.registry(SessionHarness);
		harnessNow = () => harness.value;
		const busy = object.writable(0);
		object.contribute(WorkerBusy, busy);
		let live = true;
		const keepalive = cacheKeepalive({
			main: () =>
				settings.value?.known && !settings.value.ended
					? conversationId(settings.value.main)
					: undefined,
			conversation: async (id, ctx) =>
				harness.value?.durable.conversation(id, ctx),
			plan: (sessionId) => plans.get(sessionId),
			busy: (delta) => {
				if (live) busy.set(busy.value + delta);
			},
		});
		object.open(
			async () => {},
			() => {
				live = false;
				keepalive.cancel();
			},
		);

		object.contribute(HarnessPlugins, [
			defineExtension({
				name: openaiResponsesPlugin.id("codex-relationship"),
				hooks: [
					...keepalive.hooks,
					...checkpoints.hooks,
					routes.externalHook,
					hook(GenerationTask, {
						afterResponse(message, api) {
							diagnostics.afterResponse(api.conversationId, message);
						},
						// Both transports need the relationship before stream setup, not in onPayload.
						async beforeRequest(_args, api, context) {
							const ownDoc = await api.snapshot(
								ProviderDoc,
								api.conversationId,
								context,
							);
							if (ownDoc?.sessionId) {
								const first = (
									await api.snapshot(LiveDoc, api.conversationId, context)
								)?.run?.first;
								const ref = (await api.agent(context)).model;
								if (ref && isCodex(ref.provider)) {
									const conversation =
										await harness.value?.durable.conversation(
											api.conversationId,
											context,
										);
									beginCodexRun(
										ownDoc.sessionId,
										conversation && first !== undefined
											? await codexIdentity(conversation, first, context)
											: undefined,
									);
								}
							}
							const current = settings.value;
							if (!current || !current.known) return;
							const mainConvId = conversationId(current.main);
							if (api.conversationId === mainConvId) return;
							let subagentName: string | undefined;
							for (const [key, entry] of current.conversations) {
								if (conversationId(key) === api.conversationId) {
									subagentName = entry.name;
									break;
								}
							}
							if (subagentName === undefined) return;
							const parentDoc = await api.snapshot(
								ProviderDoc,
								mainConvId,
								context,
							);
							if (
								!ownDoc?.sessionId ||
								!parentDoc?.sessionId ||
								ownDoc.sessionId === parentDoc.sessionId
							)
								return;
							const subagentKind =
								subagentName.replace(/[^\x21-\x7e]+/g, "-").slice(0, 64) ||
								"subagent";
							rememberRelationship(ownDoc.sessionId, {
								parentThreadId: parentDoc.sessionId,
								subagentKind,
								cacheAffinityId: parentDoc.sessionId,
							});
						},
					}),
				],
			}),
		]);
	});

	self.contribute(ModelProviderCode, [
		{
			kind: OpenAIResponsesKind.name,
			load: async () => {
				const [codex, direct] = await Promise.all([
					loadProvider("openai-codex"),
					loadProvider("openai"),
				]);
				if (!codex || !direct)
					throw new Error(
						"howaboua.openai-responses: missing pi-ai OpenAI provider",
					);

				const prepare = (
					...[model, context, options]: Parameters<Provider["stream"]>
				) => {
					const flags = readAndStripFlags(options?.headers);
					// Never pair a credential with the other route's definition during a catalog change.
					const matches =
						flags.mode === "direct"
							? model.api === "openai-responses" &&
								model.baseUrl === "https://api.openai.com/v1"
							: model.api === "openai-codex-responses" &&
								model.baseUrl === "https://chatgpt.com/backend-api";
					if (!matches)
						throw new Error(
							"The model does not match this OpenAI sign-in. Select the model again.",
						);
					if (options?.sessionId && flags.mode === "codex") {
						const plan = keepalivePlan(flags.keepalive, model.id);
						plans.delete(options.sessionId);
						if (plan) plans.set(options.sessionId, plan);
						if (plans.size > MAX_RELATIONSHIPS) {
							const oldest = plans.keys().next();
							if (!oldest.done) plans.delete(oldest.value);
						}
					}
					if (flags.mode === "direct" && flags.provider)
						Object.assign(flags, routes.override(flags.provider, model.id));
					const known = options?.sessionId
						? relationshipBySessionId.get(options.sessionId)
						: undefined;
					const relationship: CodexAgentRelationship | undefined = known && {
						parentThreadId: known.parentThreadId,
						subagentKind:
							flags.mode === "codex" ? "thread_spawn" : known.subagentKind,
						...(options?.cacheRetention !== "none"
							? { cacheAffinityId: known.cacheAffinityId }
							: {}),
					};
					const origOnPayload = options?.onPayload;
					const codexLike = flags.mode === "codex" || flags.codexFeatures;
					// Snapshot once: a settings change can't split the headers and body.
					const family = resolveCodexModelFamily(model.id) ?? "other";
					const override =
						flags.mode === "codex" &&
						flags.provider &&
						isCodex(flags.provider) &&
						// Durable sets onPayload for generations, not its background summaries.
						origOnPayload &&
						!flags.compact &&
						!flags.refresh &&
						!options?.disableContinuation
							? fastRules().find(
									(rule) =>
										rule.provider === flags.provider && rule.family === family,
								)?.tier
							: undefined;
					const serviceTier = codexLike
						? resolveFastModeServiceTier(flags.fast, model.id, override)
						: undefined;
					const applyVerbosity = shouldApplyVerbosity(
						flags.mode,
						flags.verbosityScope,
						flags.codexFeatures,
						model.provider,
						model.api,
						model.id,
					);
					const responsesLite =
						flags.mode === "codex"
							? supportsSubscriptionResponsesLite(model.id)
							: flags.codexFeatures &&
								flags.proxyResponsesLite &&
								model.api === "openai-responses" &&
								supportsProxyResponsesLite(model.id);
					const nextHeaders = codexLike
						? applyCodexHeaders(
								flags.headers,
								relationship,
								model.id,
								serviceTier,
								flags.subagentHeadersEnabled,
								responsesLite,
							)
						: flags.headers;

					const catalogHints = {};
					const prepared: Pick<
						NonNullable<Parameters<Provider["streamSimple"]>[2]>,
						"headers" | "onPayload" | "transport"
					> = {
						...(flags.mode === "codex" && options?.transport === undefined
							? { transport: "auto" }
							: {}),
						...(nextHeaders ? { headers: nextHeaders } : {}),
						// WebSocket preconnect reads the option before onPayload runs.
						...(override ? { serviceTier } : {}),
						onPayload: async (payload, currentModel) => {
							const next = origOnPayload
								? await origOnPayload(payload, currentModel)
								: payload;
							const request = checkpoints.readable(
								next === undefined ? payload : next,
								options?.sessionId,
							);
							let body = applyCodexBody(
								projectToolAudio(
									recordings.project(request, model.id),
									model.id,
									context,
								),
								relationship,
								flags.subagentHeadersEnabled,
								{
									applyVerbosity,
									verbosity: flags.verbosity,
									serviceTier: override === "off" ? "off" : serviceTier,
									applyRelationship: codexLike,
									responsesLite,
								},
							);
							if (responsesLite)
								body = await prepareLiteImages(
									body,
									images(),
									options?.cacheRetention === "none"
										? undefined
										: options?.sessionId,
								);
							return flags.mode === "codex"
								? applyDaybreakAccess(
										body,
										model.baseUrl,
										options,
										flags.daybreak,
										catalogHints,
									)
								: body;
						},
					};
					const diagnostic = diagnostics.request(
						flags.cacheDiagnostics,
						flags.mode,
						options,
					);
					return {
						transcript:
							flags.mode === "codex" ? deferCellAudio(context) : context,
						transport:
							flags.mode === "direct"
								? direct
								: codexTransport(responsesLite, diagnostic.transport),
						prepared: {
							...prepared,
							...diagnostic.callbacks,
							...(flags.mode === "codex" ? { catalogHints } : {}),
						},
						diagnostic,
						responsesLite,
					};
				};

				// Work that spends tokens without adding a reply.
				const usageStream = (
					model: Parameters<Provider["streamSimple"]>[0],
					work: () => Promise<Usage | undefined>,
				) => {
					const stream = createAssistantMessageEventStream();
					const message = (usage: Usage, errorMessage?: string) => ({
						role: "assistant" as const,
						content: [],
						api: model.api,
						provider: model.provider,
						model: model.id,
						usage,
						stopReason: errorMessage ? ("error" as const) : ("stop" as const),
						...(errorMessage ? { errorMessage } : {}),
						timestamp: Date.now(),
					});
					void (async () => {
						const usage = await work();
						const done = message(usage ?? noUsage());
						stream.push({ type: "done", reason: "stop", message: done });
						stream.end(done);
					})().catch((error: unknown) => {
						const failed = message(
							noUsage(),
							error instanceof Error ? error.message : String(error),
						);
						stream.push({
							type: "error",
							reason: "error",
							error: failed as never,
						});
						stream.end(failed);
					});
					return stream;
				};

				// Settings may have changed since the request this repeats.
				const refreshStream = (
					...[model, options]: [
						Parameters<Provider["streamSimple"]>[0],
						NonNullable<Parameters<Provider["streamSimple"]>[2]>,
					]
				) =>
					usageStream(model, async () => {
						const flags = readAndStripFlags(options.headers);
						const allowed =
							flags.mode === "codex" &&
							model.api === "openai-codex-responses" &&
							keepalivePlan(flags.keepalive, model.id);
						return allowed
							? await refreshCodexCache(model, options, async (body) => {
									const { service_tier: _tier, ...rest } = body;
									const tier = resolveFastModeServiceTier(flags.fast, model.id);
									return (await applyDaybreakAccess(
										{
											...rest,
											text: {
												...(body["text"] as object | undefined),
												verbosity: flags.verbosity,
											},
											...(tier ? { service_tier: tier } : {}),
										},
										model.baseUrl,
										options,
										flags.daybreak,
									)) as Record<string, unknown>;
								})
							: undefined;
					});
				const compactStream = (
					...[model, context, options]: [
						Parameters<Provider["streamSimple"]>[0],
						Parameters<Provider["streamSimple"]>[1],
						NonNullable<Parameters<Provider["streamSimple"]>[2]>,
					]
				) =>
					usageStream(model, async () => {
						const { compact, compaction } = readAndStripFlags(options.headers);
						const job = compact && checkpoints.job(compact);
						if (!job) throw new Error("This compaction has ended");
						const { method, keepTokens } = compaction;
						if (method === "pi") {
							job.result = { method };
							return undefined;
						}
						const { transcript, prepared, responsesLite } = prepare(
							model,
							context,
							{ ...options, onPayload: (payload) => job.restore(payload) },
						);
						const { usage, window } = await compactCodex(
							model,
							transcript,
							{ ...options, ...prepared, requiredCompaction: job.required },
							responsesLite,
							{ tokens: keepTokens, skip: isSummary },
						);
						job.result = {
							method,
							window: recordings.restore(window),
							usage,
						};
						return usage;
					});

				return {
					...codex,
					getModels: () => subscriptionModels(codex),
					getAllModels: () => subscriptionModels(codex),
					stream: (model, context, options) => {
						const { transcript, transport, prepared, diagnostic } = prepare(
							model,
							context,
							options,
						);
						return diagnostic.observe(
							transport.stream(model, transcript, {
								...options,
								...prepared,
							} as typeof options),
						);
					},
					streamSimple: (model, context, options) => {
						if (options?.headers?.[REFRESH_HEADER])
							return refreshStream(model, options);
						if (options?.headers?.[COMPACT_HEADER])
							return compactStream(model, context, options);
						const { transcript, transport, prepared, diagnostic } = prepare(
							model,
							context,
							options,
						);
						return diagnostic.observe(
							transport.streamSimple(model, transcript, {
								...options,
								...prepared,
							}),
						);
					},
				};
			},
		},
	]);
});
