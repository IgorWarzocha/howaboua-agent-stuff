import { sitesPlugin } from "./plugin.ts";
export const messages = sitesPlugin.messages({
	en: {
		called: "Used Sites",
		calling: "Using Sites",
		docs: "Read Sites documentation",
		reading: "Reading Sites documentation",
		deployment: "Deployment",
		kindTitle: "ChatGPT Sites",
		tickUse: "Use",
		tickConfigure: "Configure",
		enabled: "Enable ChatGPT Sites tools",
		shareWarning:
			"Agents in this place can deploy and manage hosted ChatGPT Sites using the place's connected Codex sign-in.",
	},
});
