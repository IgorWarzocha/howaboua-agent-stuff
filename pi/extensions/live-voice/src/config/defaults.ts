import type {
	VoiceConfig,
	VoiceContextModel,
	VoiceLanSection,
	VoiceShortcutsConfig,
} from "../types.ts";
import {
	DEFAULT_VOICE_CONTEXT_SECTION,
	DEFAULT_OPENAI_VOICE_SECTION,
	DEFAULT_GROK_VOICE_SECTION,
	DEFAULT_GEMINI_VOICE_SECTION,
	DEFAULT_NATIVE_AUDIO_SECTION,
} from "../voice-core/settings.ts";
export {
	DEFAULT_VOICE_CONTEXT_SECTION,
	DEFAULT_OPENAI_VOICE_SECTION,
	DEFAULT_GROK_VOICE_SECTION,
	DEFAULT_GEMINI_VOICE_SECTION,
	DEFAULT_NATIVE_AUDIO_SECTION,
};

export const VOICE_CONFIG_BASENAME = "pi-live-voice.json";

export const DEFAULT_VOICE_LAN_PORT = 43_120;

export const DEFAULT_OPENAI_CONTEXT_MODEL: VoiceContextModel = {
	provider: "openai-codex",
	modelId: "gpt-6-luna",
};

export const DEFAULT_VOICE_SHORTCUTS: VoiceShortcutsConfig = {
	clips: "ctrl+alt+a",
	voice: "ctrl+alt+space",
	dictation: "ctrl+alt+d",
	dictationMode: "push",
	mute: "ctrl+alt+m",
	server: "ctrl+alt+g",
};

export const DEFAULT_VOICE_LAN_SECTION: VoiceLanSection = {
	customWebApp: false,
};

const DEFAULT_VOICE_CONFIG: VoiceConfig = {
	nativeAudio: DEFAULT_NATIVE_AUDIO_SECTION,
	provider: "openai",
	shortcuts: DEFAULT_VOICE_SHORTCUTS,
	lan: DEFAULT_VOICE_LAN_SECTION,
	context: DEFAULT_VOICE_CONTEXT_SECTION,
	openai: DEFAULT_OPENAI_VOICE_SECTION,
	grok: DEFAULT_GROK_VOICE_SECTION,
	gemini: DEFAULT_GEMINI_VOICE_SECTION,
};

export function createDefaultVoiceConfig(): VoiceConfig {
	return structuredClone(DEFAULT_VOICE_CONFIG);
}
