import { PI_CALL_INSTRUCTIONS } from "./shared/gemini/conversation-context.ts";
import { VOICE_PROMPT } from "./shared/grok/prompt.ts";
import {
	CONNECTED_PI_RUNTIME_CONTRACT,
	readCodexVoicePromptSchemaVersion,
} from "./shared/openai/system-prompt.ts";
import { CODEX_VOICE_TEMPLATE } from "./shared/openai/template.ts";
import { stripMarkdownComments } from "./shared/prompt-markdown.ts";
import type { VoiceSettings } from "./settings.ts";

const version = readCodexVoicePromptSchemaVersion(CODEX_VOICE_TEMPLATE);
if (!version)
	throw new Error("The bundled OpenAI voice prompt needs a schema marker.");
export const voicePrompts = {
	openai: {
		version,
		text:
			CONNECTED_PI_RUNTIME_CONTRACT +
			"\n\n" +
			stripMarkdownComments(CODEX_VOICE_TEMPLATE),
	},
	grok: { version: 1, text: VOICE_PROMPT },
	gemini: { version: 1, text: PI_CALL_INSTRUCTIONS },
};
export function voicePrompt({
	provider,
	prompts,
	systemPrompt,
}: VoiceSettings) {
	const template = voicePrompts[provider];
	const override = prompts?.[provider];
	// Previously a single field appended instructions to all three providers.
	if (override === undefined && systemPrompt.trim())
		return { ...template, text: template.text + "\n\n" + systemPrompt.trim() };
	return override ?? template;
}
export function promptInstructions(text: string) {
	const instructions = stripMarkdownComments(text);
	if (!instructions)
		throw new Error("Enter voice instructions or restore the default prompt.");
	return instructions;
}
