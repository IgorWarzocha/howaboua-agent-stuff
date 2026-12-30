import {
	admin,
	bool,
	editor,
	type IdOf,
	method,
	obj,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { AgentTools } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { webPlugin } from "./plugin.ts";
export { messages } from "./messages.ts";

export const WebSettingsKind = webPlugin.thing("settings", {
	implements: AgentTools,
	version: 4,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: { enabled: bool() },
	methods: {
		setEnabled: method(obj({ enabled: bool() }), bool()),
	},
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
	seed: { name: "Codex Web Run", input: {} },
});
export type WebSettingsId = IdOf<typeof WebSettingsKind>;
export const WebSettingsId = str<WebSettingsId>();
