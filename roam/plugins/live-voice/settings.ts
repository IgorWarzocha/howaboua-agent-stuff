import {
	arr,
	bool,
	checkValue,
	int,
	nullable,
	num,
	obj,
	oneOf,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { voicePlugin } from "./plugin.ts";
import {
	VOICE_PROVIDERS,
	OPENAI_VOICE_MODELS,
	OPENAI_V3_VOICES,
	OPENAI_LIVE_VOICES,
	OPENAI_REALTIME_VOICES,
	OPENAI_SPEECH_EAGERNESS_LEVELS,
	GEMINI_THINKING_LEVELS,
	GEMINI_ACTIVITY_DETECTION,
	GEMINI_ACTIVITY_HANDLING,
	GEMINI_SPEECH_START_SENSITIVITIES,
	GEMINI_SPEECH_END_SENSITIVITIES,
	GEMINI_TURN_COVERAGE,
	DEFAULT_GEMINI_VOICE_SECTION,
	DEFAULT_GROK_VOICE_SECTION,
	DEFAULT_OPENAI_VOICE_SECTION,
} from "./shared/settings.ts";
export {
	GEMINI_TRANSCRIBE_MODEL,
	VOICE_PROVIDER_LABELS,
} from "./shared/settings.ts";

const id = str({
	min: 1,
	max: 512,
	pattern: String.raw`^[^\s\p{Cc}](?:[^\p{Cc}]*[^\s\p{Cc}])?$`,
});
const ms = nullable(int({ min: 0, max: 2_147_483_647 }));
const schema = obj({
	provider: oneOf(...VOICE_PROVIDERS),
	shareContext: bool(),
	dictationMode: oneOf("push", "toggle"),
	openai: obj({
		model: oneOf(...OPENAI_VOICE_MODELS),
		apiProvider: id,
		liveVoice: oneOf(...OPENAI_LIVE_VOICES),
		speechEagerness: oneOf(...OPENAI_SPEECH_EAGERNESS_LEVELS),
		realtimeVoice: oneOf(...OPENAI_REALTIME_VOICES),
		v3Voice: oneOf(...OPENAI_V3_VOICES),
		delegationAcknowledgements: bool(),
	}),
	grok: obj({
		access: oneOf("oauth", "api_key"),
		model: id,
		voice: id,
		speed: num({ min: Number.MIN_VALUE }),
		silenceSeconds: num({ min: 0, max: Number.MAX_VALUE / 1000 }),
		language: id,
		reasoning: oneOf("high", "none"),
		webSearch: bool(),
		autoResume: bool(),
	}),
	gemini: obj({
		smartDictation: bool(),
		customVocabulary: bool(),
		vocabulary: arr(id, { max: 1000 }),
		voice: str({ max: 512, pattern: String.raw`^[^\p{Cc}\p{Zl}\p{Zp}]*$` }),
		languageCode: str({ max: 512 }),
		thinkingLevel: oneOf(...GEMINI_THINKING_LEVELS),
		activityDetection: oneOf(...GEMINI_ACTIVITY_DETECTION),
		startOfSpeechSensitivity: oneOf(...GEMINI_SPEECH_START_SENSITIVITIES),
		endOfSpeechSensitivity: oneOf(...GEMINI_SPEECH_END_SENSITIVITIES),
		prefixPaddingMs: ms,
		silenceDurationMs: ms,
		activityHandling: oneOf(...GEMINI_ACTIVITY_HANDLING),
		turnCoverage: oneOf(...GEMINI_TURN_COVERAGE),
	}),
});
export type VoiceSettings = Static<typeof schema>;
export type GeminiVoiceSection = VoiceSettings["gemini"];
export type GrokVoiceSection = VoiceSettings["grok"];
export type OpenAIVoiceSection = VoiceSettings["openai"];
function createDefaultVoiceSettings(): VoiceSettings {
	const {
		model,
		apiProvider,
		liveVoice,
		speechEagerness,
		realtimeVoice,
		v3Voice,
		delegationAcknowledgements,
	} = DEFAULT_OPENAI_VOICE_SECTION;
	const grok = DEFAULT_GROK_VOICE_SECTION;
	return {
		provider: "openai",
		shareContext: true,
		dictationMode: "push",
		openai: {
			model,
			apiProvider,
			liveVoice,
			speechEagerness,
			realtimeVoice,
			v3Voice,
			delegationAcknowledgements,
		},
		grok: {
			access: grok.access,
			model: grok.model,
			voice: grok.voice,
			speed: grok.speed,
			silenceSeconds: grok.silenceSeconds,
			language: grok.language,
			reasoning: grok.reasoning,
			webSearch: grok.webSearch,
			autoResume: grok.autoResume,
		},
		gemini: { ...DEFAULT_GEMINI_VOICE_SECTION, vocabulary: [] },
	};
}
export const LiveVoicePreference = voicePlugin.preference<VoiceSettings>(
	"settings",
	{ version: 1, schema, default: createDefaultVoiceSettings() },
);

function validate(value: unknown): asserts value is VoiceSettings {
	const issue = checkValue(schema, value);
	if (issue) throw new Error("Invalid Live Voice settings at " + issue);
}
export function parseVoiceSettings(input: unknown): VoiceSettings {
	const value: unknown = typeof input === "string" ? JSON.parse(input) : input;
	validate(value);
	const { gemini } = value;
	let languageCode = "";
	if (gemini.languageCode) {
		try {
			languageCode = Intl.getCanonicalLocales(gemini.languageCode)[0] ?? "";
		} catch {
			throw new Error("Enter a language code such as en-GB or leave it blank.");
		}
	}
	if (JSON.stringify(value).length > 131072)
		throw new Error("Shorten the custom vocabulary before saving.");
	return { ...value, gemini: { ...gemini, languageCode } };
}
export function serializeVoiceSettings(settings: VoiceSettings): string {
	const { gemini } = settings;
	if (settings.provider === "gemini" && gemini.customVocabulary)
		return JSON.stringify(settings);
	return JSON.stringify({ ...settings, gemini: { ...gemini, vocabulary: [] } });
}
export function geminiInputTranscription(
	config: GeminiVoiceSection,
	use: "conversation" | "dictation",
) {
	return {
		...(config.customVocabulary && config.vocabulary.length
			? { customVocabulary: config.vocabulary }
			: {}),
		...(use === "dictation" && config.smartDictation ? { mode: "SMART" } : {}),
	};
}
