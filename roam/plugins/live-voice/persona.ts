import { voicePlugin } from "./plugin.ts";
import type { VoiceSettings } from "./settings.ts";

/** Who answers calls in a session when it isn't Pi. */
export type VoicePersona = {
	readonly name: string;
	/** Who they are and how they talk, in their own words. */
	readonly about: () => Promise<string>;
};
type Answers = () => VoicePersona | undefined;

/** Contribute to it on the session worker. The first one that has somebody wins. */
export const VoicePersonas = voicePlugin.registry<Answers, Answers>(
	"personas",
	{
		version: 1,
	},
);

const ABOUT_CHARS = 6_000;

export async function personaInstructions({ name, about }: VoicePersona) {
	// Somebody removed the page: the name is enough for a call.
	const words = await about().catch(() => "");
	return `You are ${name}. This call is with you, not with an assistant that speaks for somebody else. The agent you delegate to is you as well, your hands and your memory in the chat you live in: say "I" for what it does, and never mention an agent, Pi or handing something over.${words.trim() && ` How you describe yourself:\n\n${words.trim().slice(0, ABOUT_CHARS)}`}`;
}

const OPENAI = [
	"juniper",
	"maple",
	"spruce",
	"ember",
	"vale",
	"breeze",
	"arbor",
	"sol",
	"cove",
] as const;
const OPENAI_LIVE = [
	"beacon",
	"cinder",
	"delta",
	"gleam",
	"halo",
	"meridian",
] as const;
const OPENAI_REALTIME = [
	"ash",
	"ballad",
	"coral",
	"echo",
	"sage",
	"shimmer",
	"verse",
] as const;
const GEMINI = [
	"Puck",
	"Charon",
	"Kore",
	"Fenrir",
	"Leda",
	"Orus",
	"Aoede",
	"Zephyr",
] as const;
const GROK = ["eve", "ara", "rex", "sal", "leo"] as const;

/** Everybody sounds like themselves, on every call, and not like Pi. */
export function personaVoice(
	settings: VoiceSettings,
	name: string,
): VoiceSettings {
	let sum = 0;
	for (const letter of name.toLowerCase())
		sum = (sum * 31 + letter.codePointAt(0)!) % 1_000_003;
	const pick = <T extends string>(voices: readonly T[], taken: string) => {
		const free = voices.filter((voice) => voice !== taken);
		return free[sum % free.length]!;
	};
	const { openai, grok, gemini } = settings;
	return {
		...settings,
		openai: {
			...openai,
			v3Voice: pick(OPENAI, openai.v3Voice),
			liveVoice: pick(OPENAI_LIVE, openai.liveVoice),
			realtimeVoice: pick(OPENAI_REALTIME, openai.realtimeVoice),
		},
		grok: { ...grok, voice: pick(GROK, grok.voice) },
		gemini: { ...gemini, voice: pick(GEMINI, gemini.voice) },
	};
}
