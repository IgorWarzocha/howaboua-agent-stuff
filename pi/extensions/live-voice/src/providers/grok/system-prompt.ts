import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_DIR_NAME, getAgentDir } from "@earendil-works/pi-coding-agent";
import {
	readMarkdownPrompt,
	seedPromptTemplate,
} from "../../shared/prompt-markdown.ts";
import { CALL_RULES, VOICE_PROMPT } from "../../voice-core/grok/prompt.ts";
import { getRealtimeSystemPromptPath } from "../../shared/realtime-prompt-paths.ts";

const BASENAME = "GROK-REALTIME-SYSTEM-PROMPT.md";

export function loadVoicePrompt(cwd: string, agentDir = getAgentDir()): string {
	const globalPath = join(agentDir, BASENAME);
	const template = readFileSync(
		new URL(`./${BASENAME}`, import.meta.url),
		"utf8",
	);
	seedPromptTemplate(globalPath, template);
	const global =
		readMarkdownPrompt(globalPath, "Grok voice instructions") ?? "";
	const project =
		readMarkdownPrompt(
			join(cwd, CONFIG_DIR_NAME, BASENAME),
			"Grok voice instructions",
			true,
		) ?? "";
	// The voice prompt every provider shares. This provider's own file adds to it.
	const shared =
		readMarkdownPrompt(
			getRealtimeSystemPromptPath(agentDir),
			"realtime voice instructions",
			true,
		) ?? "";
	return [
		shared ? CALL_RULES : VOICE_PROMPT,
		shared,
		global && `# User instructions\n\n${global}`,
		project && `# Project level instructions\n\n${project}`,
	]
		.filter(Boolean)
		.join("\n\n");
}
