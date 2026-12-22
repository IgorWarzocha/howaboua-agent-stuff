import { int, obj, type Static, str } from "@earendil-works/pi-roam/v1";
import { defineMentionType } from "@earendil-works/pi-roam/v1/mentions";
import { voicePlugin } from "./plugin.ts";

export const RecordingSubject = obj({
	id: str({ pattern: "^[0-9a-f]{32}$" }),
	seconds: int({ min: 0 }),
});
export type RecordingSubject = Static<typeof RecordingSubject>;

/** A dictated recording in a draft. Only dictation makes one. */
export const RecordingMention = defineMentionType(
	voicePlugin.id("recording"),
	RecordingSubject,
);
