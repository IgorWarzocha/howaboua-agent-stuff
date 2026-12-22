import {
	arr,
	bool,
	int,
	nullable,
	num,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import type { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import {
	VOICE_PROVIDERS,
	VOICE_CONTEXT_REASONING_LEVELS,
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
	DEFAULT_VOICE_CONTEXT_SECTION,
	DEFAULT_GEMINI_VOICE_SECTION,
	DEFAULT_NATIVE_AUDIO_SECTION,
	DEFAULT_GROK_VOICE_SECTION,
	DEFAULT_OPENAI_VOICE_SECTION,
} from "./shared/settings.ts";
export { GEMINI_TRANSCRIBE_MODEL } from "./shared/settings.ts";

const id = str({
	min: 1,
	max: 512,
	pattern: String.raw`^[^\s\p{Cc}](?:[^\p{Cc}]*[^\s\p{Cc}])?$`,
});
const prompt = opt(
	nullable(
		obj({ version: int({ min: 1 }), text: str({ min: 1, max: 40000 }) }),
	),
);
const ms = nullable(int({ min: 0, max: 2_147_483_647 }));
export const schema = obj({
	provider: oneOf(...VOICE_PROVIDERS),
	systemPrompt: str({ max: 32000 }),
	prompts: opt(obj({ openai: prompt, grok: prompt, gemini: prompt })),
	context: obj({
		forwardReasoningSummaries: opt(bool()),
		refreshAfterCompaction: opt(bool()),
		model: union([
			oneOf("current", "off"),
			obj({
				provider: str<ProviderId>({ min: 1, max: 200 }),
				modelId: str<ModelId>({ min: 1, max: 200 }),
			}),
		]),
		reasoning: oneOf(...VOICE_CONTEXT_REASONING_LEVELS),
	}),
	dictationMode: oneOf("push", "toggle"),
	recordings: opt(
		obj({ enabled: bool(), keepDays: int({ min: 1, max: 365 }) }),
	),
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
export const defaultRecordings = {
	enabled: DEFAULT_NATIVE_AUDIO_SECTION.enabled,
	keepDays: DEFAULT_NATIVE_AUDIO_SECTION.retentionDays,
};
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
		systemPrompt: "",
		context: {
			model: "current",
			forwardReasoningSummaries:
				DEFAULT_VOICE_CONTEXT_SECTION.forwardReasoningSummaries,
			refreshAfterCompaction:
				DEFAULT_VOICE_CONTEXT_SECTION.refreshAfterCompaction,
			reasoning: DEFAULT_VOICE_CONTEXT_SECTION.reasoning,
		},
		dictationMode: "push",
		recordings: defaultRecordings,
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
/** A passed caller hears another voice, so the switch is clear. */
export function alternateVoice(settings: VoiceSettings): VoiceSettings {
	const openai = DEFAULT_OPENAI_VOICE_SECTION;
	const grok = DEFAULT_GROK_VOICE_SECTION;
	const other = <T>(current: T, alternate: T, primary: T) =>
		current === alternate ? primary : alternate;
	return {
		...settings,
		openai: {
			...settings.openai,
			v3Voice: other(
				settings.openai.v3Voice,
				openai.v3AlternateVoice,
				openai.v3Voice,
			),
			liveVoice: other(
				settings.openai.liveVoice,
				openai.liveAlternateVoice,
				openai.liveVoice,
			),
			realtimeVoice: other(
				settings.openai.realtimeVoice,
				openai.realtimeAlternateVoice,
				openai.realtimeVoice,
			),
		},
		grok: {
			...settings.grok,
			voice: other(settings.grok.voice, grok.alternateVoice, grok.voice),
		},
		gemini: {
			...settings.gemini,
			voice: other(settings.gemini.voice, "Kore", "Puck"),
		},
	};
}
export const defaultVoiceSettings = createDefaultVoiceSettings();
export function normalizeVoiceSettings(value: VoiceSettings): VoiceSettings {
	const { gemini } = value;
	let languageCode = "";
	if (gemini.languageCode) {
		try {
			languageCode = Intl.getCanonicalLocales(gemini.languageCode)[0] ?? "";
		} catch {
			throw new Error("Enter a language code such as en-GB or leave it blank.");
		}
	}
	if (JSON.stringify(value).length > 262144)
		throw new Error(
			"Shorten the voice prompt or custom vocabulary before saving.",
		);
	return { ...value, gemini: { ...gemini, languageCode } };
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
