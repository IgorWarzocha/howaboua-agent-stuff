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
import { sitesPlugin } from "./plugin.ts";
export { messages } from "./messages.ts";

export const SitesSettingsKind = sitesPlugin.thing("settings", {
	implements: AgentTools,
	version: 2,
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
	seed: { name: "ChatGPT Sites", input: {} },
});
export type SitesSettingsId = IdOf<typeof SitesSettingsKind>;
export const SitesSettingsId = str<SitesSettingsId>();

export const SITES_TOOL = agentTool(SitesSettingsKind.name, "sites");
export const DOCUMENTATION_TOOL = agentTool(
	SitesSettingsKind.name,
	"documentation",
);
export const STATUS_TOOL = agentTool(SitesSettingsKind.name, "status");
