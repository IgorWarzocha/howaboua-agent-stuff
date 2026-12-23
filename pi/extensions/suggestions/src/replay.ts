import type {
	AssistantMessage,
	Message,
	Model,
	Api,
} from "@earendil-works/pi-ai";
import {
	convertToLlm,
	type ContextWithSystemEvent,
	type ExtensionAPI,
	type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
	cheapToRepeat,
	continued,
	missedCache,
	repeatLevel,
} from "./shared/replay.js";

type Messages = ContextWithSystemEvent["messages"];

// The toolkit rewrites these requests on their way out. Only Pi Codex Provider
// can repeat one: it kept what it sent.
const rewritten = new Set<Api>([
	"openai-codex-responses",
	"openai-responses",
	"azure-openai-responses",
]);
const REPEAT_CHANNEL = "pi-codex-provider:repeat-request:v1";

/** The chat's last request and its answer, to ask its model for a draft from the cache. */
export class LastRequest {
	private sent: Messages | undefined;
	private last: { messages: Messages; answer: AssistantMessage } | undefined;
	private readonly uncached = new Set<string>();
	private readonly pi: ExtensionAPI;

	constructor(pi: ExtensionAPI) {
		this.pi = pi;
	}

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

	private kept(model: Model<Api>, { responseId }: AssistantMessage): boolean {
		let kept = false;
		const accept = () => {
			kept = true;
		};
		this.pi.events.emit(REPEAT_CHANNEL, { model, responseId, accept });
		return kept;
	}

	/** Undefined when a repeat can't use the cache, or the chat has none. */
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
			this.uncached.has(lane) ||
			!cheapToRepeat(last.answer.usage) ||
			(rewritten.has(model.api) && !this.kept(model, last.answer))
		)
			return undefined;
		const reasoning = repeatLevel(model, last.answer.thinkingLevel ?? "off");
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
					...(reasoning === "off" ? {} : { reasoning }),
				},
			)
			.result();
		if (reply.stopReason === "error" || missedCache(reply.usage))
			this.uncached.add(lane);
		return reply;
	}
}
