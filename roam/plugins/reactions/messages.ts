import { reactionsPlugin } from "./plugin.ts";

export const messages = reactionsPlugin.messages({
	en: {
		kindTitle: "Reactions",
		tickUse: "Use",
		tickConfigure: "Configure",
	},
});

export const settingsMessages = reactionsPlugin.messages(
	{
		en: {
			intro:
				"Choose a reaction beside a finished reply. Shortcuts apply to the latest reply while you type.",
			empty: "No reactions. The picker is hidden.",
			later: "With next message",
			now: "Start a turn",
			immediate: "Send this reaction immediately when the agent is idle.",
			add: "Add reaction",
			edit: "Edit reaction",
			remove: "Remove reaction",
			save: "Save changes",
			restore: "Restore defaults",
			resetTitle: "Restore default reactions?",
			resetNote:
				"Replace this list with OK, Reconsider, Push and Verify. This also removes custom shortcuts.",
			icon: "Icon",
			label: "Label",
			position: "Position",
			shortcut: "Shortcut",
			record: "Record shortcut",
			listening: "Press keys",
			clear: "Clear shortcut",
			invalidKey: "Use Ctrl, Alt or Super with a key, or press F1 to F12.",
			taken: "Roam already uses this shortcut.",
			duplicateKey: (name: string) => "This shortcut belongs to " + name + ".",
			duplicateIcon: (name: string) => "This icon belongs to " + name + ".",
			invalid: "Use one visible icon and a single line of text for the label.",
			stale: "Reactions changed elsewhere. Close this editor and try again.",
		},
	},
	"settings",
);
