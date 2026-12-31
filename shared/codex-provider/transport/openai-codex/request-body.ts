import { clampOpenAIPromptCacheKey } from "../../prompt-cache-key.ts";
import { standingInstructionBlock } from "../request-provenance.ts";
import {
	clampThinkingLevel,
	getDeclaredTools,
	getInitialSystemMessage,
	getSystemMessageText,
	resolveTranscript,
	resolveTranscriptTools,
	type Api,
	type Model,
	type SystemMessage,
	type TranscriptContext,
} from "@earendil-works/pi-ai";
import { createGrammarToolInputProperties } from "../constrained-sampling.ts";
import {
	CODEX_TOOL_CALL_PROVIDERS,
	convertResponsesMessages,
	convertResponsesTools,
} from "../openai-responses/shared.ts";
import { supportsCodexReasoningUpdates } from "../model-identity.ts";
import { startingEffort } from "../reasoning-updates.ts";
import { clampCodexReasoningEffort } from "./request-limits.ts";
import { codexCacheSessionId } from "./cache-session.ts";
import type { OpenAICodexStreamOptions, ResponsesBody } from "./types.ts";

function applyCodexSystemMessageOrder(
	originalContext: TranscriptContext,
	resolved: TranscriptContext,
	orderSystemMessage?: ((message: SystemMessage) => SystemMessage) | undefined,
): TranscriptContext {
	if (resolved === originalContext || !orderSystemMessage) return resolved;
	const head = getInitialSystemMessage(resolved.messages);
	if (!head?.sections?.["runtime_guidelines"]) return resolved;
	return {
		...resolved,
		messages: [orderSystemMessage(head), ...resolved.messages.slice(1)],
	};
}

export function resolveCodexTranscript<TApi extends Api>(
	model: Model<TApi>,
	context: TranscriptContext,
	orderSystemMessage?: ((message: SystemMessage) => SystemMessage) | undefined,
): TranscriptContext {
	const compat = model.compat as
		| { supportsMidConvoSystemMessages?: boolean | undefined }
		| undefined;
	const resolved = resolveTranscript(
		context,
		compat?.supportsMidConvoSystemMessages,
	);
	return applyCodexSystemMessageOrder(context, resolved, orderSystemMessage);
}

export function resolveCodexRequestedReasoningEffort<TApi extends Api>(
	model: Model<TApi>,
	options?: OpenAICodexStreamOptions,
): string | undefined {
	const clampedReasoning =
		options?.reasoning && model.reasoning
			? clampThinkingLevel(model, options.reasoning)
			: undefined;
	const reasoningEffort =
		options?.reasoningEffort ??
		(clampedReasoning === "off" ? "none" : clampedReasoning);
	if (reasoningEffort === undefined) return undefined;
	const thinkingLevelMap = model.thinkingLevelMap as
		| Record<string, string | null | undefined>
		| undefined;
	const level = reasoningEffort === "none" ? "off" : reasoningEffort;
	const mappedEffort = thinkingLevelMap?.[level];
	if (mappedEffort === null) return undefined;
	const effort = mappedEffort ?? reasoningEffort;
	return effort === "none"
		? effort
		: clampCodexReasoningEffort(model.id, effort);
}

export function buildRequestBody<TApi extends Api>(
	model: Model<TApi>,
	context: TranscriptContext,
	options?: OpenAICodexStreamOptions,
	preResolvedContext?: TranscriptContext | undefined,
): ResponsesBody {
	const compat = model.compat as
		| {
				supportsStrictMode?: boolean | undefined;
				supportsOpenAIGrammarTools?: boolean | undefined;
				supportsMidConvoSystemMessages?: boolean | undefined;
				supportsAdditionalTools?: boolean | undefined;
				supportsToolSearch?: boolean | undefined;
		  }
		| undefined;
	const supportsStrictMode = compat?.supportsStrictMode ?? true;
	const supportsOpenAIGrammarTools =
		compat?.supportsOpenAIGrammarTools ?? false;
	const supportsMidConvoSystemMessages =
		compat?.supportsMidConvoSystemMessages ?? false;
	const supportsAdditionalTools = compat?.supportsAdditionalTools ?? false;
	const supportsToolSearch = compat?.supportsToolSearch ?? false;
	const grammarToolInputProperties =
		options?.grammarToolInputProperties ??
		createGrammarToolInputProperties(
			getDeclaredTools(context.messages),
			supportsOpenAIGrammarTools,
		);
	const emitsOpenAIGrammarTools =
		supportsOpenAIGrammarTools || grammarToolInputProperties.size > 0;
	const allowedToolCallProviders =
		emitsOpenAIGrammarTools && !CODEX_TOOL_CALL_PROVIDERS.has(model.provider)
			? new Set([...CODEX_TOOL_CALL_PROVIDERS, model.provider])
			: CODEX_TOOL_CALL_PROVIDERS;
	const normalizedContext = preResolvedContext
		? applyCodexSystemMessageOrder(
				context,
				preResolvedContext,
				options?.orderSystemMessage,
			)
		: resolveCodexTranscript(model, context, options?.orderSystemMessage);
	// Initial tools stay top-level; only additions after the last removal or
	// redeclaration are emitted in place by our Responses serializer.
	const transcriptTools = resolveTranscriptTools(
		normalizedContext.messages,
		supportsAdditionalTools || supportsToolSearch ? "additions" : "none",
	);
	const toolOptions = {
		supportsStrictMode,
		supportsOpenAIGrammarTools: emitsOpenAIGrammarTools,
	};
	const effectiveReasoningEffort = resolveCodexRequestedReasoningEffort(
		model,
		options,
	);
	const inlineEffort =
		options?.effortFromReplies && supportsCodexReasoningUpdates(model);
	const messages = convertResponsesMessages(
		model,
		context,
		allowedToolCallProviders,
		{
			includeSystemPrompt: false,
			supportsMidConvoSystemMessages,
			supportsAdditionalTools,
			supportsToolSearch,
			toolOptions,
			normalizedContext,
			transcriptTools,
			...(inlineEffort ? { effort: effectiveReasoningEffort } : {}),
		},
	);
	const initialSystemMessage = getInitialSystemMessage(
		normalizedContext.messages,
	);
	const instructions = initialSystemMessage
		? getSystemMessageText(initialSystemMessage)
		: "";
	if (instructions.length > 0) {
		messages.unshift({
			type: "message",
			role: "developer",
			content: [standingInstructionBlock(instructions)],
		});
	}

	const cacheSessionId = codexCacheSessionId(options);
	const body: ResponsesBody = {
		model: model.id,
		store: false,
		stream: true,
		input: messages,
		text: {
			verbosity: ((
				options as { textVerbosity?: string | undefined } | undefined
			)?.textVerbosity ?? "low") as string,
		},
		include: ["reasoning.encrypted_content"],
		prompt_cache_key:
			cacheSessionId === undefined
				? undefined
				: clampOpenAIPromptCacheKey(cacheSessionId),
		tool_choice: options?.toolChoice ?? "auto",
		parallel_tool_calls: true,
		...(cacheSessionId
			? {
					client_metadata: {
						session_id: cacheSessionId,
						thread_id: cacheSessionId,
					},
				}
			: {}),
	};

	// The Codex ChatGPT-backed endpoint rejects output-token cap fields with
	// `Unsupported parameter: max_output_tokens`. Pi's branch summarizer passes
	// `maxTokens`, so forwarding it breaks `/tree` summaries and extensions that
	// use `ctx.navigateTree(..., { summarize: true })`.

	if (
		(options as { temperature?: number | undefined } | undefined)
			?.temperature !== undefined
	) {
		body.temperature = (
			options as { temperature?: number | undefined }
		).temperature;
	}

	const serviceTier = (
		options as { serviceTier?: string | undefined } | undefined
	)?.serviceTier;
	if (serviceTier !== undefined) {
		body.service_tier = serviceTier;
	}
	if (options?.accessPrograms) body.access_programs = options.accessPrograms;

	if (transcriptTools.requestTools.length > 0) {
		body.tools = convertResponsesTools(transcriptTools.requestTools, {
			strict: false,
			...toolOptions,
		});
	}

	if (effectiveReasoningEffort !== undefined) {
		body.reasoning = {
			effort:
				(inlineEffort
					? startingEffort(normalizedContext.messages, model)
					: undefined) ?? effectiveReasoningEffort,
			summary: ((
				options as { reasoningSummary?: string | undefined } | undefined
			)?.reasoningSummary ?? "auto") as string,
		};
	}

	return body;
}
