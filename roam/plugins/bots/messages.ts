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
		rules: "Rules",
		rulesNote:
			"What it may do alone, what it asks about first and what it never does. Only people can change this, and it counts at once. Empty: the text above. For limits it can’t get around, use Guardian.",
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
		wakesUp: "Wakes up by itself",
		every: "At most",
		everyHours: (hours: number) =>
			hours === 24
				? "once a day"
				: hours === 48
					? "every two days"
					: `every ${hours} hours`,
		wokeUp: "Woke up by itself",
		freshAt: "Starts fresh at",
		freshAtNote:
			"In tokens. Then it writes the note right after the reply, quiet or not. Lower costs less.",
		quietTime: "Nobody around. It takes some time for itself and starts fresh.",
		fullTime: "A lot was said. It writes itself a note and starts fresh.",
		jobs: "Jobs",
		thisBot: "This chat",
		everyBot: "All bots",
		noJobs:
			"Nothing taken on. Hand a bot something and tell it that it’s theirs now.",
		waiting: "Waiting for you",
		stateWorking: "Working on it",
		stateSleeping: "Sleeping",
		over: "Ended",
		couldNot: "Couldn’t",
		wakes: (at: string) => `wakes ${at}`,
		answerInInbox: "Answer in the Inbox, or in its chat.",
		cancel: "Cancel",
		cancelNote: "The bot forgets this job. What it made stays.",
		whereItStands: "Where it stands",
		question: "A bot has a question",
		answer: "Answer",
		send: "Send",
		skip: "Go on without me",
		jobTurn: (title: string) => `Working on: ${title}`,
		save: "Save",
		following: (name: string) => `${name} is reading along`,
		working: (name: string) => `${name} is thinking…`,
		failed: (name: string) => `${name} couldn’t answer`,
		untag: (name: string) => `Remove ${name}`,
		tagged: (who: string, chat: string) => `${who} tagged me in ${chat}`,
		openChat: "Open chat",
	},
});
