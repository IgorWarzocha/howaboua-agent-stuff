import { cardsPlugin } from "./plugin.ts";

export const messages = cardsPlugin.messages({
	en: {
		title: "Cards",
		note: "The agent can answer with something you click, fill in or read at a glance.",
		draw: "Draw cards",
		hidden: "Off here: agents here and below write plain answers.",
		card: "Card",
		shared: "Shared checklist",
		choice: "Shared choice",
		number: "Shared number",
		save: "Save shared number",
		saved: "Saved",
		unavailable: "Shared controls are unavailable.",
		notSaved: "Couldn't save this change.",
		failed: "This card can't be shown.",
		cantWrite: "You can't write in this chat.",
	},
});
