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
	Server,
	WorkspaceId,
	ThingId,
	PersonId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { voicePlugin } from "./plugin.ts";
import { RecordingSubject } from "./recording-mention.ts";

import { messages } from "./settings/messages.ts";
import { schema } from "./settings.ts";
import { VOICE_PROVIDERS, OPENAI_VOICE_MODELS } from "./shared/settings.ts";
import { PluginSettings } from "./shared/roam-settings-group/group.ts";
export const VoiceSettingsKind = voicePlugin.thing("settings", {
	implements: PluginSettings,
	version: 5,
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
	/** The conversation that passed the caller here. */
	from?: string;
}>("call");
/** What was said on a call. Shown to people, never sent to Pi's model. */
export const VoiceTurnEntry = voicePlugin.entry<{
	role: "user" | "assistant";
	name: string;
	text: string;
}>("turn");
/** Speech Pi has not received yet when a call ends. */
export const VoiceTailEntry = voicePlugin.entry<null>("tail");
/** A task handed over from a call. The model reads the full delegation. */
export const VoiceRequestEntry = voicePlugin.entry<{ text: string }>("request");
const input = union([
	obj({ type: lit("connected") }),
	audio,
	data,
	obj({ type: lit("mute"), muted: bool() }),
	obj({ type: lit("drained"), id }),
	obj({ type: lit("finish") }),
	obj({ type: lit("ping") }),
	obj({ type: lit("moved"), id, error: opt(str({ max: 1000 })) }),
	obj({ type: lit("activate"), id }),
]);
export type VoiceInput = Static<typeof input>;
/** Where a passed caller came from: `agent` names a subagent, or `main`. */
const origin = obj({
	session: SessionId,
	agent: str({ min: 1, max: 200 }),
	name: str({ min: 1, max: 500 }),
});
const note = str({ max: 8000 });
const transfer = obj({
	type: lit("transfer"),
	id,
	session: SessionId,
	/** Null: the session's main conversation. */
	conversation: nullable(ConversationKey),
	from: origin,
	note,
});
export type VoiceTransfer = Static<typeof transfer>;
const arrival = obj({ from: origin, note, alternate: bool() });
export type VoiceArrival = Static<typeof arrival>;
const output = union([
	audio,
	data,
	transfer,
	/** The destination can take the call. It connects once the page answers `activate`. */
	obj({ type: lit("prepared"), id }),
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
	obj({
		type: lit("final"),
		text: str(),
		recording: opt(RecordingSubject),
	}),
	obj({ type: lit("ended") }),
	obj({ type: lit("error"), message: str(), partial: opt(str()) }),
]);
export type VoiceEvent = Static<typeof output>;
const start = obj({
	mode,
	offer: opt(sdp),
	arrival: opt(arrival),
});
export type VoiceStart = Static<typeof start>;

export const VoiceChannel = voicePlugin.remote("channel", {
	version: 8,
	state: { controls: whileFollowed(nullable(controls)) },
	params: { session: SessionId, conversation: ConversationKey, call: id },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: { start: method(start), input: method(input), stop: method() },
	events: { output },
	ticks: { send: { gives: ["controls", "start", "input", "stop", "output"] } },
});

export const DictationMode = voicePlugin.preference<"push" | "toggle">(
	"dictation-mode",
	{
		version: 1,
		schema: oneOf("push", "toggle"),
		default: "push",
	},
);
export const SendOnFinish = voicePlugin.preference<boolean>("send-on-finish", {
	version: 1,
	schema: bool(),
	default: false,
});

export const DraftProvider = voicePlugin.preference<ThingId | null>(
	"draft-provider",
	{
		version: 1,
		schema: nullable(ThingId),
		default: null,
	},
);

export const DraftSettings = voicePlugin.remote("draft-settings", {
	version: 3,
	params: {
		workspace: WorkspaceId,
		thing: ThingId,
		personal: bool(),
		destination: WorkspaceId,
		destinationThing: ThingId,
	},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: {
		selected: nullable(ThingId),
		options: arr(obj({ provider: ThingId, name: str() })),
	},
	methods: { share: method(nullable(ThingId)) },
});
export const DraftChannel = voicePlugin.remote("draft-channel", {
	version: 2,
	params: {
		workspace: WorkspaceId,
		thing: ThingId,
		call: id,
		providerHome: WorkspaceId,
		personal: str<ThingId | "">(),
		feed: bool(),
	},
	hostAddress: () => Server(),
	admission: obj({
		person: PersonId,
		provider: ThingId,
		approvedBy: PersonId,
	}),
	methods: { start: method(start), input: method(input), stop: method() },
	events: { output },
	state: { available: bool(), captureKey: str() },
	ticks: {
		send: {
			gives: ["available", "captureKey", "start", "input", "stop", "output"],
		},
	},
});

export { type VoicePersona, VoicePersonas } from "./persona.ts";
export {
	type VoiceTool,
	voiceTool,
	type VoiceToolCall,
	VoiceTools,
} from "./tools.ts";
