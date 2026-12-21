// Adds subagent metadata and prompt cache affinity to Codex and Direct Responses.
// Strictly preserves ProviderDoc.sessionId (never mutates or overrides sessionId).

import {
	contribute,
	defineFacet,
	type Provider,
} from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import {
	defineExtension,
	GenerationTask,
	hook,
	loadProvider,
	ProviderDoc,
	type ProviderHeaders,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	SessionSettings,
	thingHarness,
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
} from "./codex-helpers.ts";
import type {
	CodexVerbosity,
	FastModeConfig,
	VerbosityScope,
} from "./contract.ts";
import { OpenAIResponsesKind, type ResponsesMode } from "./contract.ts";
import { projectToolAudio } from "./tool-audio.ts";
import { openaiResponsesPlugin } from "./plugin.ts";

const MAX_RELATIONSHIPS = 256;
const MODE_HEADER = "x-howaboua-openai-mode";
const SUBAGENT_HEADER = "x-howaboua-openai-subagent";
const VERBOSITY_HEADER = "x-howaboua-openai-verbosity";
const VERBOSITY_SCOPE_HEADER = "x-howaboua-openai-verbosity-scope";
const FAST_HEADER = "x-howaboua-openai-fast";
const CODEX_FEATURES_HEADER = "x-howaboua-openai-codex-features";
const RESPONSES_LITE_HEADER = "x-howaboua-openai-responses-lite";

type StreamFlags = {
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
		if (lower === MODE_HEADER) {
			flags.mode = value === "direct" ? "direct" : "codex";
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
		} else {
			continue;
		}
		next ??= { ...headers };
		delete next[key];
	}
	flags.headers = next ?? headers;
	return flags;
}

export default defineFacet((host, self) => {
	const relationshipBySessionId = new Map<string, CodexAgentRelationship>();

	const rememberRelationship = (
		sessionId: string,
		rel: CodexAgentRelationship,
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

	thingHarness(self, OpenAIResponsesKind);

	contribute(host, openaiResponsesPlugin.id("worker"), (object) => {
		const settings = object.registry(SessionSettings);

		object.contribute(HarnessPlugins, [
			defineExtension({
				name: openaiResponsesPlugin.id("codex-relationship"),
				hooks: [
					hook(GenerationTask, {
						// Both transports need the relationship before stream setup, not in onPayload.
						async beforeRequest(_args, api, context) {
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
							const ownDoc = await api.snapshot(
								ProviderDoc,
								api.conversationId,
								context,
							);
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
					const stock = flags.mode === "direct" ? direct : codex;
					const known = options?.sessionId
						? relationshipBySessionId.get(options.sessionId)
						: undefined;
					const relationship =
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
						flags.mode === "direct" &&
						flags.codexFeatures &&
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
						// pi-ai defaults to WebSocket but only enables continuation for an explicit transport.
						...(flags.mode === "codex" && options?.transport === undefined
							? { transport: "auto" }
							: {}),
						...(nextHeaders ? { headers: nextHeaders } : {}),
						onPayload: async (payload, currentModel) => {
							const next = origOnPayload
								? await origOnPayload(payload, currentModel)
								: payload;
							return applyCodexBody(
								projectToolAudio(
									next === undefined ? payload : next,
									model.id,
									context,
								),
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
						},
					};
					return { stock, prepared };
				};

				return {
					...codex,
					stream: (model, context, options) => {
						const { stock, prepared } = prepare(model, context, options);
						// Only common stream fields change; retain the API-specific options.
						return stock.stream(model, context, {
							...options,
							...prepared,
						} as typeof options);
					},
					streamSimple: (model, context, options) => {
						const { stock, prepared } = prepare(model, context, options);
						return stock.streamSimple(model, context, {
							...options,
							...prepared,
						});
					},
				};
			},
		},
	]);
});
