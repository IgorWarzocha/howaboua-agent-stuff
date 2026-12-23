import { suggestionsPlugin } from "./plugin.ts";

export const messages = suggestionsPlugin.messages({
	en: {
		kindTitle: "Suggestions",
		tickUse: "Use its settings",
		tickConfigure: "Change its settings",
		enabled: "Suggest my next message",
		enabledNote:
			"Shows a draft under the message box after a reply. Uses the model's quota.",
		model: "Suggestion model",
		modelNote: "Reads recent messages and replies, not tool results.",
		sessionModel: "The conversation's model",
		modelsUnavailable: "Can't list the models here.",
		instructions: "Instructions",
		save: "Save",
		use: "Use this suggestion",
		dismiss: "Dismiss",
	},
});
