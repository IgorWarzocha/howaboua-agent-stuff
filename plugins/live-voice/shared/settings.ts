export const VOICE_PROVIDERS = ["openai", "grok", "gemini"] as const;
export type VoiceProviderId = (typeof VOICE_PROVIDERS)[number];
export const VOICE_PROVIDER_LABELS = {
	openai: "OpenAI",
	grok: "Grok",
	gemini: "Gemini",
} satisfies Record<VoiceProviderId, string>;

export const OPENAI_VOICE_MODELS = [
	"codex-live-1.1",
	"api-live-1.1",
	"realtime-2.1",
	"realtime-2.1-mini",
] as const;
export type OpenAIVoiceModel = (typeof OPENAI_VOICE_MODELS)[number];

export const OPENAI_VOICE_MODEL_OPTIONS = {
	"codex-live-1.1": { label: "Codex Live 1.2 (OAuth)", kind: "codex" },
	"api-live-1.1": { label: "GPT Live 1.2 (API)", kind: "live" },
	"realtime-2.1": { label: "GPT-Realtime-2.1 (API)", kind: "realtime" },
	"realtime-2.1-mini": {
		label: "GPT-Realtime-2.1 Mini (API)",
		kind: "realtime",
	},
} as const satisfies Record<
	OpenAIVoiceModel,
	{ label: string; kind: "codex" | "live" | "realtime" }
>;

// GPT-Live and Realtime have separate catalogs, even with the same API key.
// https://developers.openai.com/api/docs/guides/live-conversations#voice-options
export const OPENAI_LIVE_VOICES = [
	"aabha",
	"bailin",
	"beacon",
	"bossa",
	"brise",
	"calandria",
	"cinder",
	"compas",
	"delta",
	"destello",
	"flitz",
	"gleam",
	"halo",
	"harema",
	"hornero",
	"juni",
	"lino",
	"luciernaga",
	"meridian",
	"nader",
	"nira",
	"noeul",
	"nuri",
	"orkun",
	"pearl",
	"quartz",
	"ripple",
	"sandeul",
	"senda",
	"shida",
	"sillage",
	"stone",
	"tanyang",
	"tempo",
	"vesper",
	"willow",
	"yaz",
	"yomna",
] as const;
type OpenAILiveVoice = (typeof OPENAI_LIVE_VOICES)[number];
export const OPENAI_SPEECH_EAGERNESS_LEVELS = [
	"low",
	"medium",
	"high",
] as const;

export const OPENAI_REALTIME_VOICES = [
	"alloy",
	"ash",
	"ballad",
	"coral",
	"echo",
	"sage",
	"shimmer",
	"verse",
	"marin",
	"cedar",
] as const;
export type OpenAIRealtimeVoice = (typeof OPENAI_REALTIME_VOICES)[number];

export const OPENAI_V3_VOICES = [
	"juniper",
	"maple",
	"spruce",
	"ember",
	"vale",
	"breeze",
	"arbor",
	"sol",
	"cove",
	"marin",
	"aube",
	"bubbie",
	"haetsal",
	"hanul",
	"himari",
	"leher",
	"miko",
	"neer",
	"porto",
	"rindo",
	"rio",
	"rivage",
	"selva",
	"sonna",
	"tinta",
	"viola",
] as const;
export type OpenAIV3Voice = (typeof OPENAI_V3_VOICES)[number];

export const OPENAI_VOICE_CHOICES = {
	codex: {
		primary: "v3Voice",
		alternate: "v3AlternateVoice",
		voices: OPENAI_V3_VOICES,
	},
	live: {
		primary: "liveVoice",
		alternate: "liveAlternateVoice",
		voices: OPENAI_LIVE_VOICES,
	},
	realtime: {
		primary: "realtimeVoice",
		alternate: "realtimeAlternateVoice",
		voices: OPENAI_REALTIME_VOICES,
	},
} as const;

export const VOICE_CONTEXT_REASONING_LEVELS = [
	"off",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
] as const;
export type VoiceContextReasoning =
	(typeof VOICE_CONTEXT_REASONING_LEVELS)[number];

export interface VoiceContextSection {
	/** `"current"` (active Pi model / Codex default), `"off"`, or `"provider/modelId"`. */
	model: string;
	reasoning: VoiceContextReasoning;
	forwardReasoningSummaries: boolean;
	refreshAfterCompaction: boolean;
}

export interface VoiceContextModel {
	provider: string;
	modelId: string;
}

export const DEFAULT_OPENAI_CONTEXT_MODEL: VoiceContextModel = {
	provider: "openai-codex",
	modelId: "gpt-6-luna",
};

export type OpenAIContextModelSetting = VoiceContextModel | "current" | null;

export interface OpenAIVoiceSection {
	model: OpenAIVoiceModel;
	apiProvider: string;
	liveVoice: OpenAILiveVoice;
	speechEagerness: (typeof OPENAI_SPEECH_EAGERNESS_LEVELS)[number];
	liveAlternateVoice: OpenAILiveVoice;
	realtimeVoice: OpenAIRealtimeVoice;
	realtimeAlternateVoice: OpenAIRealtimeVoice;
	webSearch: boolean;
	v3Voice: OpenAIV3Voice;
	v3AlternateVoice: OpenAIV3Voice;
	autoResumeRealtime: boolean;
	audioSetupCompleted: boolean;
	delegationAcknowledgements: boolean;
	inputDevice?: string | undefined;
	outputDevice?: string | undefined;
	customRustBinariesDir?: string | undefined;
}

export const GROK_VOICES = [
	"altair",
	"ara",
	"atlas",
	"aurora",
	"carina",
	"castor",
	"celeste",
	"cosmo",
	"eve",
	"helios",
	"helix",
	"iris",
	"kepler",
	"leo",
	"liora",
	"lumen",
	"luna",
	"lux",
	"naksh",
	"orion",
	"perseus",
	"rex",
	"rigel",
	"sal",
	"sirius",
	"ursa",
	"zagan",
	"zenith",
] as const;

export const GROK_MODELS = [
	"grok-voice-latest",
	"grok-voice-think-fast-2.0",
] as const;

export const GROK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

type GrokAccessMode = "oauth" | "api_key";
type GrokReasoningMode = "high" | "none";

export interface GrokVoiceSection {
	access: GrokAccessMode;
	voice: string;
	alternateVoice: string;
	model: string;
	speed: number;
	silenceSeconds: number;
	language: string;
	reasoning: GrokReasoningMode;
	webSearch: boolean;
	autoResume: boolean;
	microphone: string;
	speaker: string;
}

export const GEMINI_LIVE_MODEL = "gemini-live-1";
export const GEMINI_TRANSCRIBE_MODEL = "gemini-transcribe-live-1";
export const GEMINI_VOICE_AUDITION_URL = `https://aistudio.google.com/live?model=${GEMINI_LIVE_MODEL}`;

export const GEMINI_THINKING_LEVELS = [
	"",
	"MINIMAL",
	"LOW",
	"MEDIUM",
	"HIGH",
] as const;
export const GEMINI_ACTIVITY_DETECTION = ["automatic", "manual"] as const;
export const GEMINI_SPEECH_START_SENSITIVITIES = [
	"",
	"START_SENSITIVITY_HIGH",
	"START_SENSITIVITY_LOW",
] as const;
export const GEMINI_SPEECH_END_SENSITIVITIES = [
	"",
	"END_SENSITIVITY_HIGH",
	"END_SENSITIVITY_LOW",
] as const;
export const GEMINI_ACTIVITY_HANDLING = [
	"",
	"START_OF_ACTIVITY_INTERRUPTS",
	"NO_INTERRUPTION",
] as const;
export const GEMINI_TURN_COVERAGE = [
	"",
	"TURN_INCLUDES_ONLY_ACTIVITY",
	"TURN_INCLUDES_ALL_INPUT",
	"TURN_INCLUDES_AUDIO_ACTIVITY_AND_ALL_VIDEO",
] as const;

export interface GeminiVoiceSection {
	smartDictation: boolean;
	customVocabulary: boolean;
	/** Preset speaker ID. Empty leaves voice selection to Google. */
	voice: string;
	languageCode: string;
	thinkingLevel: (typeof GEMINI_THINKING_LEVELS)[number];
	activityDetection: (typeof GEMINI_ACTIVITY_DETECTION)[number];
	startOfSpeechSensitivity: (typeof GEMINI_SPEECH_START_SENSITIVITIES)[number];
	endOfSpeechSensitivity: (typeof GEMINI_SPEECH_END_SENSITIVITIES)[number];
	prefixPaddingMs: number | null;
	silenceDurationMs: number | null;
	activityHandling: (typeof GEMINI_ACTIVITY_HANDLING)[number];
	turnCoverage: (typeof GEMINI_TURN_COVERAGE)[number];
}

export interface NativeAudioSection {
	enabled: boolean;
	sendOnFinish: boolean;
	liveDelegation: boolean;
	retentionDays: number;
}

const DEFAULT_VOICE_CONTEXT_REASONING: VoiceContextReasoning = "high";
export const DEFAULT_VOICE_CONTEXT_SECTION: VoiceContextSection = {
	model: "current",
	reasoning: DEFAULT_VOICE_CONTEXT_REASONING,
	forwardReasoningSummaries: true,
	refreshAfterCompaction: true,
};

export const DEFAULT_OPENAI_VOICE_SECTION: OpenAIVoiceSection = {
	model: "codex-live-1.1",
	apiProvider: "openai",
	liveVoice: "gleam",
	speechEagerness: "medium",
	liveAlternateVoice: "meridian",
	realtimeVoice: "marin",
	realtimeAlternateVoice: "cedar",
	webSearch: false,
	v3Voice: "cove",
	v3AlternateVoice: "ember",
	autoResumeRealtime: true,
	audioSetupCompleted: false,
	delegationAcknowledgements: true,
};

export const DEFAULT_GROK_VOICE_SECTION: GrokVoiceSection = {
	access: "oauth",
	voice: "eve",
	alternateVoice: "ara",
	model: "grok-voice-latest",
	speed: 1,
	silenceSeconds: 0,
	language: "auto",
	reasoning: "high",
	webSearch: false,
	autoResume: true,
	microphone: "",
	speaker: "",
};

export const DEFAULT_GEMINI_VOICE_SECTION: GeminiVoiceSection = {
	smartDictation: false,
	customVocabulary: false,
	voice: "",
	languageCode: "",
	thinkingLevel: "",
	activityDetection: "automatic",
	startOfSpeechSensitivity: "",
	endOfSpeechSensitivity: "",
	prefixPaddingMs: null,
	silenceDurationMs: null,
	activityHandling: "",
	turnCoverage: "",
};

export const DEFAULT_NATIVE_AUDIO_SECTION: NativeAudioSection = {
	enabled: false,
	sendOnFinish: false,
	liveDelegation: false,
	retentionDays: 7,
};
