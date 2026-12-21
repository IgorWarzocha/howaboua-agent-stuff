// Texts people read in howaboua.nested-agents-md.

import { nestedAgentsPlugin } from "./plugin.ts";

export const messages = nestedAgentsPlugin.messages({
	en: {
		kindTitle: "Nested AGENTS.md",
		loadedFile: (path: string) => `Loaded ${path}`,
		loadedFiles: (count: number) => `Loaded ${count} guidance files`,
		tickUse: "Use",
		tickConfigure: "Configure",
		enabled: "Enable nested AGENTS.md discovery",
		enabledLine:
			"Load nested AGENTS.md files when the agent reaches a directory. Roam handles the working directory and its parents.",
	},
});
