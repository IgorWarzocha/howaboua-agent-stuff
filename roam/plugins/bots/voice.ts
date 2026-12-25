// Shared tokens only, so a bot works without Live Voice.
import { plugin, type SessionId } from "@earendil-works/pi-roam/v1";

type Answers = () =>
	| {
			readonly name: string;
			readonly about: () => Promise<string>;
	  }
	| undefined;

/** Who answers calls in a chat, on its worker. */
export const VoicePersonas = plugin("howaboua.live-voice").registry<
	Answers,
	Answers
>("personas", { version: 1 });

/** Opens a chat and calls it, on the page. Not there without Live Voice. */
export const VoiceRing = plugin("howaboua.live-voice").registry<
	(session: SessionId) => void,
	((session: SessionId) => void) | undefined
>("ring", { version: 1 });
