// Public contract of howaboua.skills: settings kind controlling progressive skill discovery.

import {
	admin,
	agentTool,
	bool,
	editor,
	type IdOf,
	method,
	nul,
	obj,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { AgentTools } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { skillsPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

export const CatalogNoticeEntry = skillsPlugin.entry<{
	names: string[];
	added: string[];
}>("catalog-update");

export const DEFAULT_SKILLS_CONFIG = {
	enabled: true,
	globalRoot: "",
	sessionRoot: "",
	includeProjectSkills: true,
	excludeUserAgentsSkills: false,
	legacyDiscovery: false,
} as const;

/** Progressive skills settings kind (`howaboua.skills.settings`), overridable per workspace/session. */
const SkillsSettingsV2 = skillsPlugin.thing("settings", {
	implements: AgentTools,
	version: 2,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: {
		enabled: bool(),
		globalRoot: str(),
		sessionRoot: str(),
		includeProjectSkills: bool(),
		excludeUserAgentsSkills: bool(),
	},
	methods: {
		setEnabled: method(obj({ enabled: bool() }), bool()),
		setIncludeProjectSkills: method(obj({ enabled: bool() }), bool()),
		setExcludeUserAgentsSkills: method(obj({ excluded: bool() }), bool()),
		setPaths: method(
			obj({ globalRoot: str(), sessionRoot: str() }),
			obj({ globalRoot: str(), sessionRoot: str() }),
		),
	},
	ticks: {
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: [
				"enabled",
				"globalRoot",
				"sessionRoot",
				"includeProjectSkills",
				"excludeUserAgentsSkills",
			],
			atLeast: viewer,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: [
				"enabled",
				"globalRoot",
				"sessionRoot",
				"includeProjectSkills",
				"excludeUserAgentsSkills",
				"setEnabled",
				"setIncludeProjectSkills",
				"setExcludeUserAgentsSkills",
				"setPaths",
			],
			atLeast: editor,
		},
	},
	input: obj({}),
	seed: { name: "Better Skills", input: {} },
});

export const SkillsSettingsKind = SkillsSettingsV2.evolve((e) =>
	e
		.addState("legacyDiscovery", bool())
		.addMethod("resetSources", obj({}), nul())
		.changeTick("use", {
			gives: [
				"enabled",
				"globalRoot",
				"sessionRoot",
				"includeProjectSkills",
				"excludeUserAgentsSkills",
				"legacyDiscovery",
			],
		})
		.changeTick("configure", {
			gives: [
				"enabled",
				"globalRoot",
				"sessionRoot",
				"includeProjectSkills",
				"excludeUserAgentsSkills",
				"legacyDiscovery",
				"setEnabled",
				"setIncludeProjectSkills",
				"setExcludeUserAgentsSkills",
				"setPaths",
				"resetSources",
			],
		}),
);

export type SkillsSettingsId = IdOf<typeof SkillsSettingsKind>;
export const SkillsSettingsId = str<SkillsSettingsId>();

/** Personal appearance; never changes the agent's available skills. */
export const ShowSkillsInSidebar = skillsPlugin.preference(
	"show-skills-in-sidebar",
	{
		version: 1,
		schema: bool(),
		default: true,
	},
);

/** Name of the worker tool exposed by `SkillsSettingsKind`. */
export const SKILLS_TOOL_NAME = agentTool(SkillsSettingsKind.name, "skills");
