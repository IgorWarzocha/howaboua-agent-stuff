import {
	type Command,
	useCommand,
	useKeyMatch,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useRef } from "react";
import { voicePlugin } from "../plugin.ts";

export const messages = voicePlugin.messages(
	{
		en: {
			home: "Home",
			collapse: "Collapse sidebar",
			expand: "Expand sidebar",
			settings: "Settings",
			none: "Hide things",
			content: "Show content",
			all: "Show all things",
			voice: "Start or end a voice call",
			dictation: "Start or finish dictation",
			mute: "Mute or unmute the microphone",
			cancel: "Cancel dictation",
			call: "Voice call",
			callStarted: (name: string) => name + " started a voice call",
			callEnded: (name: string) => name + "’s voice call ended",
			dictate: "Dictate",
			callerSaid: (name: string, text: string) =>
				name + ", on the call: " + text,
			voiceSaid: (text: string) => "Voice: " + text,
			passedHere: (name: string, from: string) =>
				name + " was passed here from " + from,
			recordingChip: (length: string) => "Recording " + length,
			recordingTitle: "Recordings",
			moving: "Passing you over",
			askedByVoice: "Asked by voice",
			working: (count: number) =>
				count === 1
					? "Pi is working"
					: "Pi is working on " + count + " requests",
			connecting: "Connecting",
			lost: "Voice connection lost.",
			dismiss: "Dismiss",
			live: "On call",
			muted: "Mic muted",
			recording: "Dictating",
			finishing: "Transcribing",
			finish: "Finish",
			stop: "End call",
			popOut: "Pop out",
			hideWindow: "Hide. The call goes on in the sidebar.",
			openChat: "Open this chat",
			abort: "Cancel",
			muteMic: "Mute",
			unmuteMic: "Unmute",
			silence: "Silence speaker",
			sound: "Enable speaker",
			resume: "Resume audio",
			empty: "No speech detected. Try dictating again.",
			failed: "Could not start Live Voice.",
		},
	},
	"composer",
);

export const commands = {
	voice: {
		id: voicePlugin.id("call"),
		title: messages.message("voice"),
		keys: ["ctrl+alt+space"],
	},
	dictation: {
		id: voicePlugin.id("dictate"),
		title: messages.message("dictation"),
		keys: ["ctrl+alt+d"],
	},
	mute: {
		id: voicePlugin.id("mute"),
		title: messages.message("mute"),
		keys: ["ctrl+alt+m"],
	},
	cancel: { id: voicePlugin.id("cancel"), title: messages.message("cancel") },
} satisfies Record<string, Command>;

// The command dispatcher owns focus, conflicts and repeats. Only a held shortcut
// (not a command menu pick or button) can finish dictation on key release.
export function useDictationCommand(
	push: boolean,
	toggle: (() => void) | undefined,
	release: () => void,
) {
	const matches = useKeyMatch(commands.dictation);
	const pressed = useRef<string | undefined>(undefined);
	const held = useRef<string | undefined>(undefined);
	useCommand(
		commands.dictation,
		toggle &&
			(() => {
				if (push) held.current = pressed.current;
				toggle();
			}),
	);
	const onRelease = useEffectEvent(release);
	useEffect(() => {
		function down(event: KeyboardEvent) {
			if (!event.repeat)
				pressed.current = matches(event) ? event.code : undefined;
		}
		function up(event?: KeyboardEvent) {
			if (!event || event.code === pressed.current) pressed.current = undefined;
			if (
				held.current !== undefined &&
				(!event || event.code === held.current)
			) {
				held.current = undefined;
				onRelease();
			}
		}
		window.addEventListener("keydown", down, true);
		window.addEventListener("keyup", up, true);
		window.addEventListener("blur", upOnBlur);
		function upOnBlur() {
			up();
		}
		return () => {
			window.removeEventListener("keydown", down, true);
			window.removeEventListener("keyup", up, true);
			window.removeEventListener("blur", upOnBlur);
		};
	}, [matches]);
}
