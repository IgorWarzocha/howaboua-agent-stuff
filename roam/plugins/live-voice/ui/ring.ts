import type { SessionId } from "@earendil-works/pi-roam/v1";
import { voicePlugin } from "../plugin.ts";

/** Opens a chat and calls it. For buttons of other plugins on the page. */
export const VoiceRing = voicePlugin.registry<
	(session: SessionId) => void,
	((session: SessionId) => void) | undefined
>("ring", { version: 1 });
