import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { prepareContext } from "../../shared/pcm-context.ts";
import type { RealtimeAudio } from "../../voice-core/pcm-audio.ts";
import {
	GeminiCall,
	type ConversationEffects,
} from "../../voice-core/gemini/call.ts";
import {
	type GeminiRuntimeConfig,
	prepareGeminiConversation,
	type PreparedGeminiConversation,
} from "./conversation-context.ts";
import { geminiInputTranscription } from "./transcription.ts";

export class GeminiConversation extends GeminiCall {
	private readonly pi: ExtensionAPI;
	private readonly ctx: ExtensionContext;
	private readonly runtimeConfig: GeminiRuntimeConfig;
	constructor(
		pi: ExtensionAPI,
		ctx: ExtensionContext,
		config: GeminiRuntimeConfig,
		audio: RealtimeAudio,
		effects: ConversationEffects,
	) {
		super(config, audio, {
			...effects,
			transcript: (entry) => pi.appendEntry("voice-pcm-transcript", entry),
		});
		this.pi = pi;
		this.ctx = ctx;
		this.runtimeConfig = config;
	}
	async start(
		key: string,
		signal: AbortSignal,
		prepared?: PreparedGeminiConversation,
	): Promise<void> {
		const {
			tools,
			instructions,
			context: summary,
		} = prepared ??
		(await prepareGeminiConversation(
			this.pi,
			this.ctx,
			this.runtimeConfig,
			signal,
		));
		signal.throwIfAborted();
		await this.connect(key, signal, {
			instructions,
			context: summary,
			inputAudioTranscription: geminiInputTranscription(
				this.runtimeConfig,
				"conversation",
			),
			tools: {
				definitions: tools.definitions,
				execute: (name, args, callId, signal) =>
					tools.execute(name, args, { ctx: this.ctx, signal, callId }),
			},
			delegate: (request, id) => {
				this.pi.sendUserMessage(
					request,
					this.ctx.isIdle() ? undefined : { deliverAs: "steer" },
				);
				this.pi.appendEntry("voice-pcm-delegation", { id, request });
			},
		});
		if (summary) this.pi.appendEntry("voice-pcm-context", { text: summary });
	}
	async compacted(signal: AbortSignal): Promise<void> {
		if (
			!this.ready ||
			!this.runtimeConfig.context.refreshAfterCompaction ||
			this.runtimeConfig.context.model === "off"
		)
			return;
		try {
			const text = await this.summarize(signal);
			if (!this.ready || signal.aborted || !text) return;
			this.pi.appendEntry("voice-pcm-context", { text });
			this.context(
				"Updated summary of the conversation, background only:\n" + text,
				false,
			);
		} catch (error) {
			if (!signal.aborted)
				this.effects.warn(
					"Gemini voice context refresh failed: " +
						(error instanceof Error ? error.message : String(error)),
				);
		}
	}

	private summarize(signal: AbortSignal): Promise<string> {
		return prepareContext(
			this.pi,
			this.ctx,
			{
				contextModel: this.runtimeConfig.context.model,
				contextReasoning: this.runtimeConfig.context.reasoning,
			},
			signal,
		);
	}
}
