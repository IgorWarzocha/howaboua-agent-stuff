// Shared optional registry token for `howaboua.ask` spoken voice prompts.
import { plugin } from "@earendil-works/pi-roam/v1";

/** Session-local worker notice. Never include question or answer content. */
export type VoicePromptReport = {
	readonly id: string;
	readonly active: boolean;
	readonly prompt: string;
};

export type VoicePromptListener = (
	report: VoicePromptReport,
) => void | Promise<void>;

/** Optional receivers contribute a listener on the session worker. */
export const VoicePrompts = plugin("howaboua.ask").registry<
	VoicePromptListener,
	readonly VoicePromptListener[]
>("realtime-voice-prompt", { version: 1 });
