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
		save: "Save",
		following: (name: string) => `${name} is reading along`,
		working: (name: string) => `${name} is thinking…`,
		failed: (name: string) => `${name} couldn’t answer`,
		untag: (name: string) => `Remove ${name}`,
		tagged: (who: string) => `${who} tagged me`,
		before: "Before that",
	},
});
