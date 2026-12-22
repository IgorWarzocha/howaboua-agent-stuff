import {
	beginCodexRun,
	codexTransport,
	prepareLiteImages,
} from "./shared/codex-transport.js";
import {
	contribute,
	defineFacet,
	type Provider,
} from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import {
	defineExtension,
	GenerationTask,
	LiveDoc,
	WorkerRuntime,
	hook,
	loadProvider,
	ProviderDoc,
	type ProviderHeaders,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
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
	VerbosityScope,
} from "./contract.ts";
import { OpenAIResponsesKind, type ResponsesMode } from "./contract.ts";
import { deferCellAudio, projectToolAudio } from "./responses/tool-audio.ts";
import { createDiagnostics } from "./diagnostics/worker.ts";
import type { CacheDiagnostics } from "./diagnostics/contract.ts";
import { installPersistent } from "./persistent/worker.ts";
import { applyDaybreakAccess } from "./daybreak/access.ts";
import { subscriptionModels } from "./daybreak/models.ts";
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
	daybreak: boolean;
	cacheDiagnostics: CacheDiagnostics;
	mode: ResponsesMode;
	subagentHeadersEnabled: boolean;
	verbosity: CodexVerbosity;
	verbosityScope: VerbosityScope;
	fast: FastModeConfig;
	codexFeatures: boolean;
	proxyResponsesLite: boolean;
	headers: ProviderHeaders | undefined;
};

function readAndStripFlags(headers: ProviderHeaders | undefined): StreamFlags {
	const flags: StreamFlags = {
		daybreak: false,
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
		} else if (lower === DAYBREAK_HEADER) {
			flags.daybreak = value === "1";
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

	installPersistent(host, self);
	const diagnostics = createDiagnostics(host);
	let images: () => WorkerRuntime["images"] = () => {
		throw new Error("Codex worker is not running");
	};
	const routes = customRoutes(self, () => images());

	contribute(host, openaiResponsesPlugin.id("worker"), (object) => {
		const settings = object.registry(SessionSettings);
		const runtime = object.registry(WorkerRuntime);
		images = () => runtime.value.images;

		object.contribute(HarnessPlugins, [
			defineExtension({
				name: openaiResponsesPlugin.id("codex-relationship"),
				hooks: [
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
								if (first !== undefined) beginCodexRun(ownDoc.sessionId, first);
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
					if (flags.mode === "direct" && flags.provider)
						Object.assign(flags, routes.override(flags.provider, model.id));
					const known = options?.sessionId
						? relationshipBySessionId.get(options.sessionId)
						: undefined;
					const relationship: CodexAgentRelationship | undefined =
						known && options?.cacheRetention === "none"
							? {
									parentThreadId: known.parentThreadId,
									subagentKind: known.subagentKind,
								}
							: known;
					const origOnPayload = options?.onPayload;
					const codexLike = flags.mode === "codex" || flags.codexFeatures;
					const serviceTier = codexLike
						? resolveFastModeServiceTier(flags.fast, model.id)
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

					const prepared: Pick<
						NonNullable<Parameters<Provider["streamSimple"]>[2]>,
						"headers" | "onPayload" | "transport"
					> = {
						...(flags.mode === "codex" && options?.transport === undefined
							? { transport: "auto" }
							: {}),
						...(nextHeaders ? { headers: nextHeaders } : {}),
						onPayload: async (payload, currentModel) => {
							const next = origOnPayload
								? await origOnPayload(payload, currentModel)
								: payload;
							const request = next === undefined ? payload : next;
							let body = applyCodexBody(
								projectToolAudio(request, model.id, context),
								relationship,
								flags.subagentHeadersEnabled,
								{
									applyVerbosity,
									verbosity: flags.verbosity,
									serviceTier,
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
						prepared: { ...prepared, ...diagnostic.callbacks },
						diagnostic,
					};
				};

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
