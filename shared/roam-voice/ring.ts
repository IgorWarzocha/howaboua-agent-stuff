// Shared optional registry token for `howaboua.live-voice` call-ringing on the page.
import { plugin, type SessionId } from "@earendil-works/pi-roam/v1";

/** Opens a chat and calls it, on the page. Absent when Live Voice is not installed. */
export const VoiceRing = plugin("howaboua.live-voice").registry<
	(session: SessionId) => void,
	((session: SessionId) => void) | undefined
>("ring", { version: 1 });
