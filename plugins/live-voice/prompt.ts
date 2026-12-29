import { CALL_INSTRUCTIONS } from "./shared/gemini/conversation-context.ts";
import { CALL_RULES } from "./shared/grok/prompt.ts";
import {
	CONNECTED_AGENT_CONTRACT,
	readCodexVoicePromptSchemaVersion,
} from "./shared/openai/system-prompt.ts";
import { CODEX_VOICE_TEMPLATE } from "./shared/openai/template.ts";
import { stripMarkdownComments } from "./shared/prompt-markdown.ts";
import type { VoiceSettings } from "./settings.ts";

const version = readCodexVoicePromptSchemaVersion(CODEX_VOICE_TEMPLATE);
if (!version)
	throw new Error("The bundled voice prompt needs a schema marker.");

/** One prompt for every provider. */
export const defaultPrompt = {
	version,
	text: stripMarkdownComments(CODEX_VOICE_TEMPLATE),
};

/** How each provider's calls work. Not editable: calls break without it. */
const callRules = {
	openai: CONNECTED_AGENT_CONTRACT,
	grok: CALL_RULES,
	gemini: CALL_INSTRUCTIONS,
};

export function promptText(text: string) {
	const prompt = stripMarkdownComments(text);
	if (!prompt)
		throw new Error("Enter voice instructions or restore the default prompt.");
	return prompt;
}

export function callInstructions(
	{ provider, prompt }: VoiceSettings,
	/** Who is on the phone, when it isn't Pi. */
	persona: string,
) {
	return [
		callRules[provider],
		promptText((prompt ?? defaultPrompt).text),
		"You can have the caller passed to another session or agent when they ask. Delegate it like any other request.",
		persona,
	]
		.filter(Boolean)
		.join("\n\n");
}
