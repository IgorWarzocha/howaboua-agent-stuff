import { AgentTools } from "@earendil-works/pi-roam/v1/harness";
import {
	admin,
	agentTool,
	bool,
	editor,
	type IdOf,
	method,
	obj,
	opt,
	str,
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

export {
	AudioKind,
	AudioData,
	AudioCreateInput,
	AudioStateData,
	AudioId,
} from "./shared/roam-media/audio-kind.ts";

export const AUDIOGEN_TOOL = agentTool(AudiogenSettingsKind.name, "audiogen");
export const AUDIOGEN_STATUS_TOOL = agentTool(
	AudiogenSettingsKind.name,
	"status",
);
