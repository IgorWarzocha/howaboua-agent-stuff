import { webPlugin } from "./plugin.ts";
export const messages = webPlugin.messages({
	en: {
		searched: "Searched the web",
		searching: "Searching the web",
		opened: "Opened a page",
		opening: "Opening a page",
		foundText: "Searched a page",
		findingText: "Searching a page",
		sources: (count: number) => count + " sources",
		kindTitle: "Codex Web Run",
		tickUse: "Use",
		tickConfigure: "Configure",
		enabled: "Enable Codex Web Run",
	},
});
