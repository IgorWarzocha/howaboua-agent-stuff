import type {
	AssistantMessage,
	Message,
	Model,
	Api,
} from "@earendil-works/pi-ai";
import {
	convertToLlm,
	type ContextWithSystemEvent,
	type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { cheapToRepeat, continued, missedCache } from "./shared/replay.js";

type Messages = ContextWithSystemEvent["messages"];

// The toolkit's Codex and Responses extensions rewrite these requests on their
// way out, which a repeat doesn't pass through.
const rewritten = new Set<Api>([
	"openai-codex-responses",
	"openai-responses",
	"azure-openai-responses",
]);

/** The chat's last request and its answer, to ask its model for a draft from the cache. */
export class LastRequest {
	private sent: Messages | undefined;
	private last: { messages: Messages; answer: AssistantMessage } | undefined;
	private readonly uncached = new Set<string>();

	clear(): void {
		this.sent = undefined;
		this.last = undefined;
	}

	request(messages: Messages): void {
		this.clear();
		this.sent = [...messages];
	}

	response(answer: AssistantMessage): void {
		this.last = this.sent && { messages: this.sent, answer };
		this.sent = undefined;
	}

	/** Undefined when a repeat can't use the cache. */
	async repeat(
		ctx: ExtensionContext,
		model: Model<Api>,
		instructions: string,
		signal: AbortSignal,
	): Promise<AssistantMessage | undefined> {
		const { last } = this;
		const lane = `${ctx.sessionManager.getSessionId()}:${model.provider}/${model.id}`;
		if (
			!last ||
			last.answer.provider !== model.provider ||
			last.answer.model !== model.id ||
			rewritten.has(model.api) ||
			this.uncached.has(lane) ||
			!cheapToRepeat(last.answer.usage)
		)
			return undefined;
		const { thinkingLevel = "off" } = last.answer;
		const reply = await ctx.modelRegistry
			.streamSimple(
				model,
				{
					messages: continued<Message>(
						convertToLlm(last.messages),
						last.answer,
						instructions,
					),
				},
				{
					signal,
					// Shares the chat's cache, not its connection.
					sessionId: ctx.sessionManager.getSessionId(),
					disableContinuation: true,
					transport: "sse",
					// Another level would miss the cache.
					...(thinkingLevel === "off" ? {} : { reasoning: thinkingLevel }),
				},
			)
			.result();
		if (missedCache(reply.usage)) this.uncached.add(lane);
		return reply;
	}
}
