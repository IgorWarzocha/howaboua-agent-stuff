import { AgentTools } from "@earendil-works/pi-roam/v1/harness";
import {
	admin,
	agentTool,
	bool,
	editor,
	type IdOf,
	method,
	obj,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { audiogenPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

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
	input: obj({}),
	seed: { name: "Codex Audiogen", input: {} },
});

export type AudiogenSettingsId = IdOf<typeof AudiogenSettingsKind>;
export const AudiogenSettingsId = str<AudiogenSettingsId>();

export const AUDIOGEN_TOOL = agentTool(AudiogenSettingsKind.name, "audiogen");
