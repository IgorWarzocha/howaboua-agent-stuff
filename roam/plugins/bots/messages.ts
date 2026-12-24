import { botsPlugin } from "./plugin.ts";

export const messages = botsPlugin.messages({
	en: {
		kindTitle: "Bot",
		tickUse: "Use",
		tickConfigure: "Configure",
		peopleAndAgents: "People and agents",
		aBot: "bot",
		name: "Name",
		nameNote:
			"People and agents tag it as @name in other chats. It reads along there until somebody removes it.",
		nameWrong: "One word, without spaces.",
		makeNote:
			"One word. Leave it empty and you find one together. The bot starts by getting to know you, in this chat.",
		welcome: "This chat is a bot now. It starts by getting to know you.",
		about: "Good for",
		aboutNote: "A few words. They show up beside its name when somebody tags.",
		pictureAdd: "Add a picture",
		pictureChange: "Change the picture",
		pages: "Its pages",
		me: "Me",
		people: "People",
		decisions: "Decisions",
		pagesNote:
			"The bot keeps these up to date. You can edit them, or select something and comment on it.",
		rest: "When it’s quiet",
		restNote:
			"After about two hours without anybody needing it, the bot writes itself a note and starts fresh, so the next chat doesn’t pay for all of today again.",
		away: "While you’re away",
		awayNote:
			"It also uses that time to tidy its pages and look into loose ends. Counts towards your usage.",
		awayPrompt: "What it does then",
		awayPromptNote:
			"What matters and what it may do without you. A bot for your budget needs other rules than one for a live app. Empty: the text above.",
		freshAt: "Starts fresh at",
		freshAtNote:
			"In tokens. Then it writes the note right after the reply, quiet or not. Lower costs less.",
		quietTime: "Nobody around. It takes some time for itself and starts fresh.",
		fullTime: "A lot was said. It writes itself a note and starts fresh.",
		save: "Save",
		following: (name: string) => `${name} is reading along`,
		working: (name: string) => `${name} is thinking…`,
		failed: (name: string) => `${name} couldn’t answer`,
		untag: (name: string) => `Remove ${name}`,
		tagged: (who: string) => `${who} tagged me`,
		before: "Before that",
	},
});
