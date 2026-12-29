// Texts people read in howaboua.ask.

import { askPlugin } from "./plugin.ts";

export const messages = askPlugin.messages({
	en: {
		kindTitle: "Ask",
		instructions: (commands: string) => "Loaded instructions for " + commands,
		answer: "Answer",
		open: "Review questions",
		openHandoff: "Review handoff",
		resume: "Resume agent",
		comment: "Comment",
		requestRephrase: "Request a rephrase",
		rephrase: "Leave blank to request a rephrase",
		submit: "Submit",
		decline: "Decline",
		failed: "Could not send your reply. Try again.",
		tickUse: "Use",
		tickConfigure: "Configure",
		enabled: "Enable Ask tool",
		enabledLine:
			"Raise structured questions and human handoffs through Pi Roam's native Inbox.",
		grill: "/grill",
		grillLine:
			"Ask focused questions and update a plan in docs/ after each round.",
		fold: "/fold",
		foldLine: "Turn a report or review into a set of decisions in Inbox.",
	},
});
