// Texts people read in howaboua.skills.

import { skillsPlugin } from "./plugin.ts";

export const messages = skillsPlugin.messages({
	en: {
		kindTitle: "Skills",
		newSkill: (name: string) => "New skill: " + name,
		newSkills: (count: number) => count + " new skills",
		tickUse: "Use",
		tickConfigure: "Configure",
		settingsDiscoveryHeading: "Discovery",
		enabled: "Enable progressive skills",
		enabledLine:
			"Let the agent look up skills when it needs them instead of loading the whole list at the start.",
		includeProjectSkills: "Include repo-level skills",
		includeProjectSkillsLine:
			"Read skills from the repo-level directory and ancestor .agents/skills directories up to the Git root.",
		excludeUserAgentsSkills: "Exclude ~/.agents/skills",
		excludeUserAgentsSkillsLine:
			"Skip the user directory shared with other agents.",
		nativeCatalogNote:
			"Keep Roam’s built-in Skills settings on so you can still mention skills. The agent finds them through this plugin instead. Choose which directories to search below.",
		settingsPathsHeading: "Skill directories",
		globalRoot: "Global skills",
		globalRootHint:
			"Leave empty to use ~/.config/pi/skills (falls back to ~/.pi/agent/skills).",
		sessionRoot: "Repo-level skills",
		sessionRootHint:
			"Defaults to .pi/skills under the working directory on the execution machine.",
		savePaths: "Save paths",
	},
});
