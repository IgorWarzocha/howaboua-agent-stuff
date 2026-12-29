// Shared optional registry token for `howaboua.live-voice` worker personas.
import { plugin } from "@earendil-works/pi-roam/v1";

type VoicePersona = {
	readonly name: string;
	/** Who they are and how they talk, in their own words. */
	readonly about: () => Promise<string>;
};

type Answers = () => VoicePersona | undefined;

/** Who answers Live Voice calls in a session when it isn't Pi. */
export const VoicePersonas = plugin("howaboua.live-voice").registry<
	Answers,
	Answers
>("personas", { version: 1 });
