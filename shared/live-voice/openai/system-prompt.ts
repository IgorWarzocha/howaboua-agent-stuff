const CODEX_VOICE_PROMPT_VERSION_PATTERN =
	/^\ufeff?<!-- codex-voice-prompt-version: (\d+) -->[ \t]*\r?$/gm;
export const CONNECTED_PI_RUNTIME_CONTRACT = `## Connected Pi runtime

You have a connected Pi agent with the active session's tools and environment. Delegate requests that require tools or actions or depend on current, external, project, or session facts not already present in the conversation. Keep self-contained conversation and reasoning in voice when no unavailable state or action is required. Never claim tools or host access are unavailable; delegate and use Pi's result.`;

export function readCodexVoicePromptSchemaVersion(
	source: string,
): number | undefined {
	const matches = [...source.matchAll(CODEX_VOICE_PROMPT_VERSION_PATTERN)];
	if (matches.length !== 1) return undefined;
	const version = Number(matches[0]?.[1]);
	return Number.isSafeInteger(version) ? version : undefined;
}
