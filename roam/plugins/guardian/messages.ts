import { guardianPlugin } from "./plugin.ts";

export const messages = guardianPlugin.messages({
	en: {
		kindTitle: "Guardian",
		tickUse: "Follow its rules",
		tickConfigure: "Change its rules",
		intro: "Rules add up: the ones set further up apply here too.",
		empty: "No rules yet, so nothing is held back.",
		add: "Add a rule",
		edit: "Edit rule",
		save: "Save",
		remove: "Remove",
		appliesTo: "Applies to",
		shell: "Shell commands",
		tool: "A tool",
		toolName: "Tool name",
		toolNameNote:
			"The tool's name is the one in Steps. * stands for anything: mcp__linear__*.",
		pattern: "Only when it matches",
		patternNote:
			"The match is a regular expression, tested on the command or the tool's input. Leave it empty for every call.",
		action: "Then",
		block: "Block it",
		ask: "Ask me",
		review: "Let a model check it",
		anything: "Every call",
		badPattern: "This isn't a valid regular expression.",
		stale: "The rules changed meanwhile. Close this and open it again.",
		reviewer: "Checking model",
		reviewerNote:
			"Reads the recent conversation and the call. It asks you when it isn't sure.",
		sessionModel: "The conversation's model",
		modelsUnavailable: "Can't list the models here.",
		yes: "Run it",
		no: "Don't run it",
		answerFailed: "Your reply didn't go through. Try again.",
		approvalTitle: "Approval needed",
		runCommand: "Run this command?",
		run: (tool: string) => `Run ${tool}?`,
	},
});
