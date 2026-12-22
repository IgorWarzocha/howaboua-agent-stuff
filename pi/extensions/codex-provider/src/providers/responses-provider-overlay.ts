import {
	clampThinkingLevel,
	createAssistantMessageEventStream,
	getDeclaredTools,
	type Api,
	type AssistantMessage,
	type Model,
	type ProviderHeaders,
	type SimpleStreamOptions,
	type TranscriptContext,
} from "@earendil-works/pi-ai";
import { createGrammarToolInputProperties } from "../shared/transport/constrained-sampling.js";
import type {
	ExtensionAPI,
	ModelRegistry,
} from "@earendil-works/pi-coding-agent";
import type { ResponseCreateParamsStreaming } from "openai/resources/responses/responses.js";
import type { ProviderConfig } from "../adapter/activation/config.ts";
import { resolveProviderPolicy } from "../adapter/provider-policy.ts";
import { codexCacheSessionId } from "../shared/transport/openai-codex/cache-session.ts";
import {
	buildRequestBody,
	resolveCodexTranscript,
} from "../shared/transport/openai-codex/request-body.ts";
import { supportsAudioInput } from "@howaboua/pi-codex-wire/audio";
import { prepareRequestAudioInput } from "../shared/transport/openai-codex/audio-input.ts";
import {
	applyResponsesLiteRequest,
	prepareResponsesLiteRequestImages,
	RESPONSES_LITE_HEADER,
} from "./openai-codex/responses-lite.ts";
import {
	hasRemoteCompactionV2Input,
	withRemoteCompactionV2Feature,
} from "../shared/transport/openai-responses/compaction-v2-feature.ts";
import {
	assertSuccessfulCodexOutput,
	codexAudioRejection,
	processCodexResponsesStream,
} from "../shared/transport/openai-codex/stream-events.ts";
import {
	audioRejection,
	boundedProviderErrorText,
} from "../shared/transport/openai-codex/errors.ts";
import { AudioRecovery } from "../shared/transport/openai-codex/transport/audio-recovery.ts";
import type {
	BeforeCodexRequestSend,
	OpenAICodexStreamOptions,
	ResponsesBody,
	StreamEventShape,
} from "../shared/transport/openai-codex/types.ts";

function initialAssistantMessage<TApi extends Api>(
	model: Model<TApi>,
): AssistantMessage {
	return {
		role: "assistant",
		content: [],
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "pending",
		timestamp: Date.now(),
	};
}

function mergeHeaders(
	...groups: Array<ProviderHeaders | undefined>
): ProviderHeaders {
	const headers = new Map<string, { name: string; value: string | null }>();
	for (const group of groups) {
		for (const [name, value] of Object.entries(group ?? {})) {
			headers.set(name.toLowerCase(), { name, value });
		}
	}
	return Object.fromEntries(
		[...headers.values()].map(({ name, value }) => [name, value]),
	);
}

function sessionAffinityHeaders(
	model: Model<"openai-responses">,
	sessionId: string | undefined,
): ProviderHeaders | undefined {
	if (!sessionId) return undefined;
	const format =
		model.compat?.sessionAffinityFormat ??
		(model.provider === "openrouter" || model.baseUrl.includes("openrouter.ai")
			? "openrouter"
			: "openai");
	if (format === "openrouter") return { "x-session-id": sessionId };
	return {
		...(format === "openai" ? { "session-id": sessionId } : {}),
		"x-client-request-id": sessionId,
	};
}

function hasHeader(
	headers: ProviderHeaders | undefined,
	name: string,
): boolean {
	const expected = name.toLowerCase();
	return Object.entries(headers ?? {}).some(
		([key, value]) =>
			key.toLowerCase() === expected && value !== null && value.trim() !== "",
	);
}

function clientAuth(
	provider: string,
	apiKey: string | undefined,
	headers: ProviderHeaders,
): { apiKey: string; headers: ProviderHeaders } {
	if (apiKey) return { apiKey, headers };
	if (hasHeader(headers, "authorization")) return { apiKey: "unused", headers };
	if (hasHeader(headers, "cf-aig-authorization")) {
		return {
			apiKey: "unused",
			headers: mergeHeaders(headers, { Authorization: null }),
		};
	}
	throw new Error(`No API key for provider: ${provider}`);
}

async function reportErrorResponse<TApi extends Api>(
	error: unknown,
	options: SimpleStreamOptions | undefined,
	model: Model<TApi>,
	APIError: typeof import("openai").APIError,
): Promise<void> {
	if (
		!(error instanceof APIError) ||
		error.status === undefined ||
		!error.headers
	)
		return;
	await options?.onResponse?.(
		{
			status: error.status,
			headers: Object.fromEntries(error.headers.entries()),
		},
		model,
	);
}

export function streamResponsesLiteProxy<TApi extends Api>(
	model: Model<TApi>,
	context: TranscriptContext,
	options?: SimpleStreamOptions &
		Pick<OpenAICodexStreamOptions, "audioRecovery">,
	beforeRequestSend?: BeforeCodexRequestSend,
) {
	const stream = createAssistantMessageEventStream();
	const output = initialAssistantMessage(model);

	void (async () => {
		try {
			const { default: OpenAI, APIError } = await import("openai");
			const resolvedContext = resolveCodexTranscript(model, context);
			const grammarToolInputProperties = createGrammarToolInputProperties(
				getDeclaredTools(context.messages),
				true,
			);
			const effectiveOptions = { ...options, grammarToolInputProperties };
			const responsesModel = model as Model<"openai-responses">;
			const cacheSessionId = codexCacheSessionId(options);
			let body: ResponsesBody = buildRequestBody(
				model,
				context,
				effectiveOptions,
			);
			if (responsesModel.compat?.promptCacheKeyMode === "disabled")
				delete body.prompt_cache_key;
			// Match Pi's sampling precedence without importing its private API module.
			const level = clampThinkingLevel(model, options?.reasoning ?? "off");
			body = {
				...body,
				...model.samplingParams,
				...model.samplingParamsByThinkingLevel?.[level],
				...options?.samplingParams,
			};
			const rewritten = await options?.onPayload?.(body, model);
			if (rewritten !== undefined) body = rewritten as ResponsesBody;
			body = applyResponsesLiteRequest(body);
			body = await prepareResponsesLiteRequestImages(body, cacheSessionId);
			if (body.input) {
				const preparedAudio = prepareRequestAudioInput(
					body.input,
					supportsAudioInput(model),
				);
				if (preparedAudio !== body.input)
					body = { ...body, input: preparedAudio };
			}
			let headers = mergeHeaders(
				model.headers,
				sessionAffinityHeaders(responsesModel, cacheSessionId),
				options?.headers,
				{ [RESPONSES_LITE_HEADER]: "true" },
			);
			if (hasRemoteCompactionV2Input(body.input))
				headers = withRemoteCompactionV2Feature(headers);
			const auth = clientAuth(model.provider, options?.apiKey, headers);
			const client = new OpenAI({
				apiKey: auth.apiKey,
				baseURL: model.baseUrl,
				fetch: options?.fetch,
				defaultHeaders: auth.headers,
			});
			const audioRecovery =
				options?.audioRecovery ?? AudioRecovery.forRequest(body);
			if (audioRecovery) body = audioRecovery.resume(body);
			let started = false;
			for (;;) {
				await beforeRequestSend?.(
					model,
					resolvedContext,
					body,
					effectiveOptions,
					true,
				);
				try {
					const response = await client.responses
						.create(body as unknown as ResponseCreateParamsStreaming, {
							...(options?.signal ? { signal: options.signal } : {}),
							...(options?.timeoutMs !== undefined
								? { timeout: options.timeoutMs }
								: {}),
							maxRetries: options?.maxRetries ?? 0,
						})
						.withResponse();
					await options?.onResponse?.(
						{
							status: response.response.status,
							headers: Object.fromEntries(response.response.headers.entries()),
						},
						model,
					);

					if (!started) {
						started = true;
						stream.push({ type: "start", partial: output });
					}
					await processCodexResponsesStream(
						response.data as unknown as AsyncIterable<StreamEventShape>,
						output,
						stream,
						model,
						{ ...effectiveOptions, audioRecovery },
					);
					break;
				} catch (error) {
					await reportErrorResponse(error, options, model, APIError);
					if (options?.signal?.aborted) throw error;
					const rejection =
						error instanceof APIError
							? audioRejection(error.status, error.error)
							: codexAudioRejection(error);
					const next = audioRecovery?.retry(rejection, body);
					if (!next) throw error;
					body = next;
				}
			}
			if (options?.signal?.aborted) throw new Error("Request was aborted");
			assertSuccessfulCodexOutput(output);
			stream.push({ type: "done", reason: output.stopReason, message: output });
			stream.end();
		} catch (error) {
			output.stopReason = options?.signal?.aborted ? "aborted" : "error";
			output.errorMessage = boundedProviderErrorText(
				error instanceof Error ? error.message : String(error),
			);
			stream.push({ type: "error", reason: output.stopReason, error: output });
			stream.end();
		}
	})();

	return stream;
}

export interface ResponsesProviderOverlay {
	applyConfig(
		config: ProviderConfig,
		modelRegistry: ResponsesModelRegistry,
	): void;
	handlesApi(provider: string, api: ResponsesApi): boolean;
	shutdown(): void;
}

type ResponsesModelRegistry = Pick<
	ModelRegistry,
	| "getAll"
	| "getProvider"
	| "getRegisteredProviderConfig"
	| "getRegisteredNativeProvider"
>;
type RegisteredProviderConfig = Parameters<ExtensionAPI["registerProvider"]>[1];
type ResponsesApi = "openai-responses" | "openai-codex-responses";

function resolveProviderApis(
	config: ProviderConfig,
	modelRegistry: ResponsesModelRegistry,
): Map<string, ResponsesApi> {
	const resolved = new Map<string, ResponsesApi>();
	for (const model of modelRegistry.getAll()) {
		// Registering a legacy overlay replaces a native registration in Pi 1.7.
		if (
			model.provider === "openai-codex" ||
			modelRegistry.getRegisteredNativeProvider(model.provider)
		)
			continue;
		const plan = resolveProviderPolicy({ model }, config);
		if (
			model.api === "openai-responses" &&
			plan.configuredResponsesModel &&
			plan.responsesFormat === "responses-lite"
		)
			resolved.set(model.provider, "openai-responses");
		else if (
			model.api === "openai-codex-responses" &&
			!resolved.has(model.provider)
		)
			resolved.set(model.provider, "openai-codex-responses");
	}
	return resolved;
}

export function createResponsesProviderOverlay(
	pi: ExtensionAPI,
	getConfig: () => ProviderConfig,
	streamCodexSimple: NonNullable<RegisteredProviderConfig["streamSimple"]>,
	beforeRequestSend?: BeforeCodexRequestSend,
): ResponsesProviderOverlay {
	const registeredProviders = new Map<
		string,
		{
			previous:
				| Pick<RegisteredProviderConfig, "api" | "streamSimple">
				| undefined;
			overlayStream: NonNullable<RegisteredProviderConfig["streamSimple"]>;
			modelRegistry: ResponsesModelRegistry;
			api: ResponsesApi;
		}
	>();
	const restoreProvider = (
		provider: string,
		registration: NonNullable<ReturnType<typeof registeredProviders.get>>,
	) => {
		const current =
			registration.modelRegistry.getRegisteredProviderConfig(provider);
		if (!current || current.streamSimple !== registration.overlayStream) return;
		const restored = { ...current };
		if (registration.previous?.streamSimple)
			restored.streamSimple = registration.previous.streamSimple;
		else delete restored.streamSimple;
		if (registration.previous?.api) restored.api = registration.previous.api;
		else if (
			!registration.previous?.streamSimple &&
			current.api === registration.api
		)
			delete restored.api;
		pi.unregisterProvider(provider);
		if (Object.keys(restored).length > 0)
			// Pi's registry getter types the same config with its internal
			// composer DTO. Restore those values without re-normalizing models.
			pi.registerProvider(provider, restored as RegisteredProviderConfig);
	};
	const shutdown = () => {
		for (const [provider, registration] of registeredProviders)
			restoreProvider(provider, registration);
		registeredProviders.clear();
	};
	const applyConfig = (
		config: ProviderConfig,
		modelRegistry: ResponsesModelRegistry,
	) => {
		const desiredProviders = resolveProviderApis(config, modelRegistry);
		for (const [provider, api] of desiredProviders) {
			const existing = registeredProviders.get(provider);
			if (
				existing?.api === api &&
				modelRegistry.getRegisteredProviderConfig(provider)?.streamSimple ===
					existing.overlayStream
			)
				continue;
			if (existing) {
				restoreProvider(provider, existing);
				registeredProviders.delete(provider);
			}
			const previous = modelRegistry.getRegisteredProviderConfig(provider);
			// Never replace a separately supplied Codex stream. Explicit Lite
			// opt-in may wrap an existing Responses stream for selected models.
			if (
				previous?.streamSimple &&
				(api !== "openai-responses" || previous.api !== api)
			)
				continue;
			const fallbackProvider = modelRegistry.getProvider(provider);
			if (!fallbackProvider)
				throw new Error(`Cannot overlay missing provider: ${provider}`);
			const overlayStream: NonNullable<
				RegisteredProviderConfig["streamSimple"]
			> = (model, context, options) => {
				if (api === "openai-codex-responses")
					return streamCodexSimple(model, context, options);
				const plan = resolveProviderPolicy({ model }, getConfig());
				if (
					model.api === "openai-responses" &&
					plan.responsesFormat === "responses-lite"
				)
					return streamResponsesLiteProxy(
						model,
						context,
						options,
						beforeRequestSend,
					);
				return fallbackProvider.streamSimple(model, context, options);
			};
			pi.registerProvider(provider, {
				api,
				streamSimple: overlayStream,
			});
			registeredProviders.set(provider, {
				previous,
				overlayStream,
				modelRegistry,
				api,
			});
		}
		for (const [provider, registration] of registeredProviders) {
			if (desiredProviders.has(provider)) continue;
			restoreProvider(provider, registration);
			registeredProviders.delete(provider);
		}
	};

	return {
		applyConfig,
		handlesApi: (provider, api) => {
			const registration = registeredProviders.get(provider);
			return (
				registration?.api === api &&
				registration.modelRegistry.getRegisteredProviderConfig(provider)
					?.streamSimple === registration.overlayStream
			);
		},
		shutdown,
	};
}
