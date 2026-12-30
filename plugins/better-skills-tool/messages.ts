// Texts people read in howaboua.skills.

import { skillsPlugin } from "./plugin.ts";

export const messages = skillsPlugin.messages({
	en: {
		kindTitle: "Better Skills",
		newSkill: (name: string) => "New skill: " + name,
		newSkills: (count: number) => count + " new skills",
		tickUse: "Use",
		tickConfigure: "Configure",
		disabled:
			"Better Skills is off here. Roam’s built-in Skills settings still apply. The agent can’t use Better Skills to find documents or read references.",
		enable: "Enable Better Skills",
	},
});
