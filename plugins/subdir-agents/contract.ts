// Public contract of howaboua.nested-agents-md: settings kind controlling scoped AGENTS.md discovery.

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
import { nestedAgentsPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

export const NestedAgentsEntry = nestedAgentsPlugin.entry<{ paths: string[] }>(
	"entry",
);

/** Nested AGENTS.md settings kind (`howaboua.nested-agents-md.settings`). */
export const NestedAgentsMdSettingsKind = nestedAgentsPlugin.thing("settings", {
	implements: AgentTools,
	version: 2,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: {
		enabled: bool(),
	},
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
	seed: { name: "Nested AGENTS.md", input: {} },
});

export type NestedAgentsMdSettingsId = IdOf<typeof NestedAgentsMdSettingsKind>;
export const NestedAgentsMdSettingsId = str<NestedAgentsMdSettingsId>();
