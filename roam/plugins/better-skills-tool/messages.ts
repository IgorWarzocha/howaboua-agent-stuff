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
			"Expose the on-demand skills tool for listing categories, reading skills, and loading references.",
		includeProjectSkills: "Include repo-level skills",
		includeProjectSkillsLine:
			"Read skills from the repo-level directory and ancestor .agents/skills directories up to the Git root.",
		excludeUserAgentsSkills: "Exclude ~/.agents/skills",
		excludeUserAgentsSkillsLine:
			"Skip the user directory shared with other agents.",
		nativeCatalogNote:
			"Keep Roam’s built-in Skills settings on for mentions. Progressive discovery hides the flat prompt catalog while the tool is available. Choose which directories to search below.",
		settingsPathsHeading: "Skill directories",
		globalRoot: "Global skills",
		globalRootHint:
			"Leave empty to use ~/.config/pi/skills (falls back to ~/.pi/agent/skills).",
		sessionRoot: "Repo-level skills",
		sessionRootHint:
			"Defaults to .pi/skills under the working directory on the execution machine.",
		savePaths: "Save paths",
		overviewHeading: "Why progressive skills?",
		overviewBody:
			"The agent lists categories and reads individual skills on demand instead of receiving the entire catalog in its prompt.",
		overviewPointCache:
			"New skills appear in a separate notice instead of changing the system prompt.",
		overviewPointTree:
			"Categorized folders: group skills under <category>/<skill>/SKILL.md so the model can list one domain at a time (for example: list code visual).",
		overviewPointRefs:
			"Scoped references: read Markdown files under references/ or beside SKILL.md without pulling an entire skill package into context.",
		overviewPointShared:
			"Shared-root safety: global ~/.agents/skills stays excluded by default because other tools may expect a flat directory there.",
		layoutHeading: "Flat vs. hierarchical layout",
		layoutFlatLabel: "Flat layout",
		layoutHierarchicalLabel: "Grouped by category",
		migrateHeading: "Reorganize a flat skills directory",
		migrateBody:
			"Hand this prompt to an agent to audit your existing flat skills folder, propose kebab-case categories, move packages safely, and verify there are no broken names or references.",
		migratePromptLabel: "Agent prompt",
		copyPrompt: "Copy prompt",
		copiedPrompt: "Copied",
		copyFailed: "Could not copy prompt",
	},
});
