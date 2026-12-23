import { normalizeCodexConfigurationUpdates } from "../shared/transport/reasoning-updates.ts";
import { supportsCodexReasoningUpdates } from "../shared/transport/model-identity.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
	registerSessionResourceCleanup,
	type Api,
	type Model,
	type Provider,
	type SystemMessage,
	type TranscriptContext,
} from "@earendil-works/pi-ai";
import { addCodexCacheAffinity } from "../shared/transport/openai-codex/headers.ts";
import { buildRequestBody } from "../shared/transport/openai-codex/request-body.ts";
import { codexCacheSessionId } from "../shared/transport/openai-codex/cache-session.ts";
import type { ResponsesFormat } from "../adapter/provider-policy.ts";
import { openAICodexProviderModels } from "./openai-codex/model-catalog.ts";
import { CODEX_RESERVE_MODEL } from "../codex-usage/reserve-policy.ts";
import { DEFAULT_CODEX_BASE_URL } from "../shared/transport/openai-codex/constants.ts";
import {
	applyResponsesLiteRequest,
	prepareResponsesLiteRequestImages,
} from "./openai-codex/responses-lite.ts";
import type {
	BeforeCodexRequestSend,
	CodexDiagnosticsSink,
	CodexUsageRecorder,
	OpenAICodexStreamOptions,
	ResponsesBody,
} from "../shared/transport/openai-codex/types.ts";
import { closeOpenAICodexWebSocketSessions } from "../shared/transport/openai-codex/websocket.ts";
import { codexCacheKeepaliveSocketSessionId } from "../shared/transport/openai-codex/websocket-stream.ts";
import { openaiCodexNativeOAuthProvider } from "./openai-codex/oauth.ts";
import { type CodexTurnState } from "../shared/transport/openai-codex/turn-state.ts";
import { normalizeResponsesToolHistory } from "../shared/transport/openai-responses/tool-history.ts";
import { projectVoiceAttachments } from "./openai-codex/voice-attachments.ts";
import { createCodexTransportStream } from "../shared/transport/openai-codex/transport-recovery.ts";
import {
	type CodexProviderRuntimeConfig,
	type CodexTransportRecoveryDependencies,
} from "../shared/transport/openai-codex/transport/request.ts";

export { closeOpenAICodexWebSocketSessions };
export type { ResponsesBody } from "../shared/transport/openai-codex/types.ts";

export function closeOpenAICodexKeepaliveWebSocketSession(
	sessionId: string,
): void {
	closeOpenAICodexWebSocketSessions(
		codexCacheKeepaliveSocketSessionId(sessionId),
	);
}

// Like Pi's stock provider, cleanup lives with the shared module pool, not an
// individual extension registration that may shut down while others still use it.
registerSessionResourceCleanup((sessionId) => {
	closeOpenAICodexWebSocketSessions(sessionId);
	if (sessionId) closeOpenAICodexKeepaliveWebSocketSession(sessionId);
});

async function prepareCodexRequestBody<TApi extends Api>(
	pi: ExtensionAPI,
	model: Model<TApi>,
	context: TranscriptContext,
	options: OpenAICodexStreamOptions | undefined,
	responsesLite: boolean,
	resolvedContext?: TranscriptContext | undefined,
): Promise<ResponsesBody> {
	let body = buildRequestBody(model, context, options, resolvedContext);
	const nextBody = await options?.onPayload?.(body, model);
	if (nextBody !== undefined) body = nextBody as ResponsesBody;
	if (responsesLite) {
		body = applyResponsesLiteRequest(body);
		body = await prepareResponsesLiteRequestImages(
			body,
			codexCacheSessionId(options),
		);
	}
	if (body.input) {
		const preparedAudio = projectVoiceAttachments(
			pi,
			model,
			body.input,
			body.model,
		).prepare();
		if (preparedAudio !== body.input) body = { ...body, input: preparedAudio };
	}
	if (!body.previous_response_id) {
		const input = normalizeResponsesToolHistory(body.input ?? []);
		if (input !== body.input) body = { ...body, input };
	}
	return normalizeCodexConfigurationUpdates(
		body,
		supportsCodexReasoningUpdates(model),
	);
}

export function registerOpenAICodexCustomProvider(
	pi: ExtensionAPI,
	options: {
		getConfig?: () => CodexProviderRuntimeConfig | undefined;
		getCacheAffinityId?: (sessionId: string) => string | undefined;
		getOrderSystemMessage?: (
			sessionId: string,
		) => ((message: SystemMessage) => SystemMessage) | undefined;
		responsesFormat: (model: Model<Api>) => ResponsesFormat;
		turnState?: CodexTurnState | undefined;
		onPreparedPayload?: ((payload: ResponsesBody) => void) | undefined;
		beforeRequestSend?: BeforeCodexRequestSend | undefined;
		/** The body of a side question that continues the session's last request. */
		continueRequest?:
			| ((
					model: Model<Api>,
					context: TranscriptContext,
					options: OpenAICodexStreamOptions | undefined,
			  ) => ResponsesBody | undefined)
			| undefined;
		takePromptHandshake?: CodexTransportRecoveryDependencies["takePromptHandshake"];
		getDiagnostics?:
			| ((sessionId: string | undefined) => CodexDiagnosticsSink | undefined)
			| undefined;
		recordUsage?: CodexUsageRecorder | undefined;
	},
) {
	const streamCodex = (
		model: Model<Api>,
		context: TranscriptContext,
		streamOptions?: OpenAICodexStreamOptions,
	) => {
		const diagnostics = options.getDiagnostics?.(streamOptions?.sessionId);
		const cacheSessionId = codexCacheSessionId(streamOptions);
		const cacheAffinityId = cacheSessionId
			? options.getCacheAffinityId?.(cacheSessionId)
			: undefined;
		const orderSystemMessage = streamOptions?.sessionId
			? options.getOrderSystemMessage?.(streamOptions.sessionId)
			: undefined;
		let requestOptions = streamOptions;
		if (cacheAffinityId && requestOptions) {
			const headers = { ...requestOptions.headers };
			addCodexCacheAffinity(headers, cacheAffinityId);
			requestOptions = { ...requestOptions, headers };
		}
		if (orderSystemMessage) {
			requestOptions = { ...requestOptions, orderSystemMessage };
		}
		const stream = createCodexTransportStream(model, context, requestOptions, {
			takePromptHandshake: options.takePromptHandshake,
			prepareRequestBody: async (model, context, streamOptions, ...rest) => {
				const repeat = options.continueRequest?.(model, context, streamOptions);
				if (!repeat)
					return prepareCodexRequestBody(
						pi,
						model,
						context,
						streamOptions,
						...rest,
					);
				const next = await streamOptions?.onPayload?.(repeat, model);
				return next === undefined ? repeat : (next as ResponsesBody);
			},
			...(options.getConfig ? { getConfig: options.getConfig } : {}),
			responsesLite: options.responsesFormat(model) === "responses-lite",
			...(options.turnState && !streamOptions?.disableContinuation
				? { turnState: options.turnState }
				: {}),
			...(options.onPreparedPayload
				? { onPreparedPayload: options.onPreparedPayload }
				: {}),
			...(options.beforeRequestSend
				? { beforeRequestSend: options.beforeRequestSend }
				: {}),
			...(diagnostics ? { getDiagnostics: () => diagnostics } : {}),
			...(options.recordUsage ? { recordUsage: options.recordUsage } : {}),
		});
		return stream;
	};
	// Pi encodes the agent's Off selector as an omitted SimpleStreamOptions.reasoning.
	// The raw stream still leaves omitted reasoning to the backend.
	const streamCodexSimple: typeof streamCodex = (model, context, options) =>
		streamCodex(
			model,
			context,
			model.reasoning &&
				options?.reasoning === undefined &&
				options?.reasoningEffort === undefined
				? { ...options, reasoningEffort: "none" }
				: options,
		);
	const models = openAICodexProviderModels();
	// Native registration puts the catalog below models.json, not above it.
	const provider: Provider<"openai-codex-responses"> = {
		id: "openai-codex",
		name: "OpenAI Codex",
		baseUrl: DEFAULT_CODEX_BASE_URL,
		auth: { oauth: openaiCodexNativeOAuthProvider },
		getModels: () => models,
		filterModels: (available) =>
			available.filter(({ id }) => id !== CODEX_RESERVE_MODEL),
		stream: streamCodex,
		streamSimple: streamCodexSimple,
	};
	pi.registerProvider(provider);
	return { provider, streamCodexSimple };
}
