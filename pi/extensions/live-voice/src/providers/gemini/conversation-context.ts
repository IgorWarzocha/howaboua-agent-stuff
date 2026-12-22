import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { PI_CALL_INSTRUCTIONS } from "../../voice-core/gemini/conversation-context.ts";
import { prepareContext } from "../../shared/pcm-context.ts";
import { readMarkdownPrompt } from "../../shared/prompt-markdown.ts";
import {
	getProjectRealtimeSystemPromptPath,
	getRealtimeSystemPromptPath,
} from "../../shared/realtime-prompt-paths.ts";
import { collectVoiceTools } from "../../tools.ts";
import type { GeminiVoiceSection, VoiceContextSection } from "../../types.ts";

export interface GeminiRuntimeConfig extends GeminiVoiceSection {
	context: VoiceContextSection;
}

export async function prepareGeminiConversation(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	config: GeminiRuntimeConfig,
	signal: AbortSignal,
) {
	const tools = collectVoiceTools(pi, "gemini");
	const globalPrompt = readMarkdownPrompt(
		getRealtimeSystemPromptPath(),
		"realtime voice instructions",
		true,
	);
	const projectPrompt = ctx.isProjectTrusted()
		? readMarkdownPrompt(
				getProjectRealtimeSystemPromptPath(ctx.cwd),
				"realtime voice instructions",
				true,
			)
		: undefined;
	const instructions = [
		PI_CALL_INSTRUCTIONS,
		globalPrompt ||
			"Speak naturally and concisely. Don't narrate tools or read updates verbatim. Share useful progress and results.",
		projectPrompt && "# Project level instructions\n\n" + projectPrompt,
	]
		.filter(Boolean)
		.join("\n\n");
	const context = await prepareContext(
		pi,
		ctx,
		{
			contextModel: config.context.model,
			contextReasoning: config.context.reasoning,
		},
		signal,
	);
	signal.throwIfAborted();
	return { context, instructions, tools };
}

export type PreparedGeminiConversation = Awaited<
	ReturnType<typeof prepareGeminiConversation>
>;
