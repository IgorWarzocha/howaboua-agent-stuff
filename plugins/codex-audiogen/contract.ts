import { AgentTools } from "@earendil-works/pi-roam/v1/harness";
import {
	admin,
	agentTool,
	bool,
	editor,
	type IdOf,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { audiogenPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** Cap persisted `.dat` continuation latents (~16 MiB raw) so huge payloads degrade gracefully. */
export const MAX_AUDIO_LATENTS_BASE64_BYTES = 22_000_000;

export const AudiogenSettingsKind = audiogenPlugin.thing("settings", {
	implements: AgentTools,
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: { enabled: bool() },
	methods: { setEnabled: method(obj({ enabled: bool() }), bool()) },
	ticks: {
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: ["enabled"],
			atLeast: viewer,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: ["enabled", "setEnabled"],
			atLeast: editor,
		},
	},
	input: obj({ enabled: opt(bool()) }),
	seed: { name: "Codex Audiogen", input: {} },
});

export type AudiogenSettingsId = IdOf<typeof AudiogenSettingsKind>;
export const AudiogenSettingsId = str<AudiogenSettingsId>();

export const AudioView = audiogenPlugin.view("audio");

export const AudioData = obj({
	format: oneOf("wav"),
	data: str(),
	durationSeconds: union([num(), nul()]),
	summary: str({ max: 240 }),
});

export const AudioStateData = obj({
	stateData: union([str(), nul()]),
});

export const AudioCreateInput = obj({
	format: oneOf("wav"),
	data: str(),
	durationSeconds: opt(num()),
	summary: opt(str({ max: 240 })),
	stateData: opt(str()),
	taskId: opt(str({ max: 128 })),
	voiceId: opt(str({ max: 128 })),
});

export const AudioKind = audiogenPlugin.thing("audio", {
	version: 1,
	make: { atLeast: editor },
	state: {
		durationSeconds: union([num(), nul()]),
		summary: str(),
		hasState: bool(),
	},
	input: AudioCreateInput,
	methods: {
		readAudio: method(obj({}), AudioData),
		readState: method(obj({}), AudioStateData),
	},
	ticks: {
		read: {
			label: messages.message("read"),
			gives: [
				"durationSeconds",
				"summary",
				"hasState",
				"readAudio",
				"readState",
			],
			atLeast: viewer,
		},
	},
});

export type AudioId = IdOf<typeof AudioKind>;
export const AudioId = str<AudioId>();

export const AUDIOGEN_TOOL = agentTool(AudiogenSettingsKind.name, "audiogen");
export const AUDIOGEN_STATUS_TOOL = agentTool(
	AudiogenSettingsKind.name,
	"status",
);
