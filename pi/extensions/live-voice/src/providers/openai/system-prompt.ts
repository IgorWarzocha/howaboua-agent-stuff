import {
	CONNECTED_PI_RUNTIME_CONTRACT,
	readCodexVoicePromptSchemaVersion,
} from "../../voice-core/openai/system-prompt.ts";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	readMarkdownPrompt,
	seedPromptTemplate,
} from "../../shared/prompt-markdown.ts";
import {
	getRealtimeSystemPromptPath,
	REALTIME_SYSTEM_PROMPT_BASENAME,
} from "../../shared/realtime-prompt-paths.ts";

const REALTIME_SYSTEM_PROMPT_CHANGELOG_BASENAME =
	"REALTIME-SYSTEM-PROMPT-CHANGELOG.md";

const PACKAGED_VOICE_DIR = dirname(fileURLToPath(import.meta.url));

export interface CodexVoiceSystemPromptStatus {
	created: boolean;
	schemaVersion?: number;
	currentSchemaVersion: number;
	current: boolean;
}

function getPackagedCodexVoiceSystemPromptPath(): string {
	return join(PACKAGED_VOICE_DIR, REALTIME_SYSTEM_PROMPT_BASENAME);
}

export function getCodexVoiceSystemPromptChangelogPath(): string {
	return join(PACKAGED_VOICE_DIR, REALTIME_SYSTEM_PROMPT_CHANGELOG_BASENAME);
}

export function prepareCodexVoiceSystemPrompt(
	promptPath: string = getRealtimeSystemPromptPath(),
	templatePath: string = getPackagedCodexVoiceSystemPromptPath(),
): CodexVoiceSystemPromptStatus {
	const template = readFileSync(templatePath, "utf8");
	const currentSchemaVersion = readCodexVoicePromptSchemaVersion(template);
	if (currentSchemaVersion === undefined)
		throw new Error(
			`Packaged Codex voice prompt at ${templatePath} must contain exactly one valid schema marker`,
		);
	const created = seedPromptTemplate(promptPath, template);
	const schemaVersion = readCodexVoicePromptSchemaVersion(
		readFileSync(promptPath, "utf8"),
	);
	return {
		created,
		...(schemaVersion === undefined ? {} : { schemaVersion }),
		currentSchemaVersion,
		current: schemaVersion === currentSchemaVersion,
	};
}

export function formatCodexVoicePromptSchemaMismatch(
	currentSchemaVersion: number,
	promptPath: string = getRealtimeSystemPromptPath(),
	changelogPath: string = getCodexVoiceSystemPromptChangelogPath(),
): string {
	return [
		"Realtime system prompt schema mismatch.",
		`Please ask your agent to read ${changelogPath} and migrate ${promptPath} to schema ${currentSchemaVersion}, while preserving your personal configuration.`,
		"This extension does not do this automatically to preserve your customisations.",
	].join("\n");
}

export function loadCodexVoiceSystemPrompt(
	promptPath: string = getRealtimeSystemPromptPath(),
	projectPromptPath?: string,
): string {
	const prompt = readMarkdownPrompt(promptPath, "Codex voice prompt", false)!;
	const connectedPrompt = `${CONNECTED_PI_RUNTIME_CONTRACT}\n\n${prompt}`;
	if (!projectPromptPath) return connectedPrompt;
	const projectPrompt = readMarkdownPrompt(
		projectPromptPath,
		"Codex voice prompt",
		true,
	);
	return projectPrompt
		? `${connectedPrompt}\n\n# Project level instructions\n\n${projectPrompt}`
		: connectedPrompt;
}
