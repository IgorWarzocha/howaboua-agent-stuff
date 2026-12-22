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

/** The Codex model that runs searches. */
export const SearchModel = str({ min: 1, max: 200, pattern: "^\\S+$" });

export const WebSettingsKind = webPlugin.thing("settings", {
	implements: AgentTools,
	version: 3,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: { enabled: bool(), model: SearchModel },
	methods: {
		setEnabled: method(obj({ enabled: bool() }), bool()),
		setModel: method(obj({ model: SearchModel }), SearchModel),
	},
	ticks: {
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: ["enabled", "model"],
			atLeast: viewer,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: ["enabled", "model", "setEnabled", "setModel"],
			atLeast: editor,
		},
	},
	input: obj({}),
	seed: { name: "Codex Web Run", input: {} },
});
export type WebSettingsId = IdOf<typeof WebSettingsKind>;
export const WebSettingsId = str<WebSettingsId>();
