import {
	arr,
	editor,
	viewer,
	whileFollowed,
	nullable,
	int,
	bool,
	lit,
	method,
	obj,
	oneOf,
	opt,
	Session,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { voicePlugin } from "./plugin.ts";

import { messages } from "./settings/messages.ts";
import { schema } from "./settings.ts";
import { VOICE_PROVIDERS, OPENAI_VOICE_MODELS } from "./shared/settings.ts";
export const VoiceSettingsKind = voicePlugin.thing("settings", {
	version: 2,
	make: { atLeast: editor, for: "people" },
	override: true,
	state: { settings: schema },
	methods: { setSettings: method(schema, schema) },
	ticks: {
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: ["settings"],
			atLeast: viewer,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: ["settings", "setSettings"],
			atLeast: editor,
		},
	},
	input: obj({}),
	seed: { name: "Live Voice", input: {} },
});
const controls = obj({
	provider: oneOf(...VOICE_PROVIDERS),
	dictationMode: oneOf("push", "toggle"),
	openaiModel: oneOf(...OPENAI_VOICE_MODELS),
	manual: bool(),
});
export type VoiceControlsSettings = Static<typeof controls>;
const mode = oneOf("call", "dictation");
export type VoiceMode = Static<typeof mode>;
const sdp = str({ min: 1, max: 65536 });
const id = str({ min: 1, max: 64 });
const data = obj({ type: lit("data"), data: str({ max: 1048576 }) });
const audio = obj({ type: lit("audio"), data: str({ max: 262144 }) });
export const VoiceCallEntry = voicePlugin.entry<{
	state: "active" | "ended";
	name: string;
}>("call");
const input = union([
	obj({ type: lit("connected") }),
	audio,
	data,
	obj({ type: lit("mute"), muted: bool() }),
	obj({ type: lit("drained"), id }),
	obj({ type: lit("finish") }),
	obj({ type: lit("ping") }),
]);
export type VoiceInput = Static<typeof input>;
const output = union([
	audio,
	data,
	obj({ type: lit("suppress"), suppressed: bool() }),
	obj({ type: lit("batch"), messages: arr(str()) }),
	obj({ type: lit("answer"), sdp }),
	obj({ type: lit("ready") }),
	obj({ type: lit("tasks"), pending: int({ min: 0 }) }),
	obj({ type: lit("clear") }),
	obj({ type: lit("drain"), id }),
	obj({ type: lit("notice"), message: str() }),
	obj({ type: lit("paused"), paused: bool() }),
	obj({ type: lit("preview"), text: str() }),
	obj({ type: lit("final"), text: str() }),
	obj({ type: lit("ended") }),
	obj({ type: lit("error"), message: str(), partial: opt(str()) }),
]);
export type VoiceEvent = Static<typeof output>;
const start = obj({ mode, offer: opt(sdp) });
export type VoiceStart = Static<typeof start>;

export const VoiceChannel = voicePlugin.remote("channel", {
	version: 3,
	state: { controls: whileFollowed(nullable(controls)) },
	params: { session: SessionId, conversation: ConversationKey, call: id },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: { start: method(start), input: method(input), stop: method() },
	events: { output },
	ticks: { send: { gives: ["controls", "start", "input", "stop", "output"] } },
});
