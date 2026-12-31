import { webPlugin } from "./plugin.ts";
export const messages = webPlugin.messages({
	en: {
		searched: "Searched the web",
		searching: "Searching the web",
		searchedImages: "Searched images",
		searchingImages: "Searching images",
		opened: "Opened",
		opening: "Opening",
		searchedFor: "Searched for",
		searchingFor: "Searching for",
		browsed: "Browsed the web",
		browsing: "Browsing the web",
		actions: (count: number) => count + " actions",
		more: (count: number) => count + " more",
		sources: (count: number) => count + " sources",
		kindTitle: "Codex Web Run",
		tickUse: "Use",
		tickConfigure: "Configure",
		enabled: "Enable Codex Web Run",
	},
});
