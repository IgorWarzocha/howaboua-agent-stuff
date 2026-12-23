import type {
	Api,
	AssistantMessage,
	Model,
	TranscriptContext,
} from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { extractAccountId } from "../../shared/transport/openai-codex/headers.ts";
import { buildRequestBody } from "../../shared/transport/openai-codex/request-body.ts";
import type {
	OpenAICodexStreamOptions,
	ResponsesBody,
} from "../../shared/transport/openai-codex/types.ts";
import { supportsCodexReasoningUpdates } from "../../shared/transport/model-identity.ts";
import { normalizeCodexConfigurationUpdates } from "../../shared/transport/reasoning-updates.ts";

/** Asks whether the request a reply answered can be continued. Emitters pass `accept`. */
const CHANNEL = "pi-codex-provider:repeat-request:v1";

type Sent = {
	provider: string;
	model: string;
	baseUrl: string;
	accountId: string;
	sessionId: string;
	body: ResponsesBody;
	responseId?: string;
	forkId?: string;
};

/**
 * The session's last request as it left, after every extension's changes. A side
 * question (`disableContinuation`) that holds its reply continues that request,
 * so the prompt cache covers it. The chat's own connection isn't used.
 */
export function createRepeatableRequest(pi: ExtensionAPI) {
	let last: Sent | undefined;
	const matches = (model: Pick<Model<Api>, "provider" | "id" | "baseUrl">) =>
		last?.provider === model.provider &&
		last.model === model.id &&
		last.baseUrl === model.baseUrl;
	const stop = pi.events.on(CHANNEL, (value) => {
		const request = value as
			| {
					model?: Model<Api>;
					responseId?: unknown;
					source?: unknown;
					forkId?: unknown;
					accept?: unknown;
			  }
			| undefined;
		if (
			request?.model &&
			matches(request.model) &&
			last?.responseId !== undefined &&
			last.responseId === request.responseId &&
			typeof request.accept === "function"
		) {
			if (request.forkId !== undefined) {
				if (
					request.source !== last.sessionId ||
					typeof request.forkId !== "string" ||
					!request.forkId
				)
					return;
				last.forkId = request.forkId;
			}
			request.accept();
		}
	});
	return {
		stop,
		clear() {
			last = undefined;
		},
		sent(
			model: Model<Api>,
			body: ResponsesBody,
			options: OpenAICodexStreamOptions | undefined,
			sessionId: string | undefined,
		) {
			if (
				!sessionId ||
				options?.sessionId !== sessionId ||
				options.disableContinuation ||
				options.canonicalCompaction ||
				options.cacheRetention === "none"
			)
				return;
			last =
				options.apiKey && !body.previous_response_id
					? {
							provider: model.provider,
							model: model.id,
							baseUrl: model.baseUrl,
							accountId: extractAccountId(options.apiKey),
							sessionId,
							body,
						}
					: undefined;
		},
		answered(message: AssistantMessage) {
			if (
				last &&
				message.responseId &&
				message.provider === last.provider &&
				message.model === last.model
			)
				last.responseId = message.responseId;
		},
		continue(
			model: Model<Api>,
			context: TranscriptContext,
			options: OpenAICodexStreamOptions | undefined,
		): ResponsesBody | undefined {
			if (
				!last?.responseId ||
				!options?.disableContinuation ||
				!options.apiKey ||
				!options.sessionId ||
				(options.sessionId !== last.sessionId &&
					options.sessionId !== last.forkId) ||
				!matches(model) ||
				extractAccountId(options.apiKey) !== last.accountId
			)
				return undefined;
			const { responseId } = last;
			const { messages } = context;
			const reply = messages.findLastIndex(
				(message) =>
					message.role === "assistant" && message.responseId === responseId,
			);
			if (reply < 0) return undefined;
			const { input } = buildRequestBody(
				model,
				{ ...context, messages: messages.slice(reply) },
				{ ...options, effortFromReplies: true },
			);
			return normalizeCodexConfigurationUpdates(
				{ ...last.body, input: [...last.body.input, ...input] },
				supportsCodexReasoningUpdates(model),
			);
		},
	};
}
