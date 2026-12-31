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
			now: "Right away",
			startTurn: "Send right away",
			immediate:
				"The agent answers it at once. You can only use it while the agent is idle.",
			add: "Add reaction",
			remove: "Remove reaction",
			save: "Save changes",
			restore: "Restore defaults",
			resetTitle: "Restore default reactions?",
			resetNote:
				"Replace this list with OK, Reconsider, Push and Verify. This also removes custom shortcuts.",
			icon: "Icon",
			searchEmoji: "Search emoji",
			noEmoji: "No matching emoji.",
			label: "Label",
			position: "Position",
			place: (at: number, of: number) => at + " of " + of,
			earlier: "Move up",
			laterPlace: "Move down",
			cancel: "Cancel",
			shortcut: "Shortcut",
			show: "Show in picker",
			inherit: "Use shared shortcut",
			shared: "Shared shortcut",
			personalReset: "Reset my picker and shortcuts",
			mine: "My reactions",
			create: "Start with the four defaults",
			copy: "Use this picker across chats",
			follow: "Use each chat’s reactions",
			forgetTitle: "Delete your personal list?",
			forgetNote:
				"Your previous picker layouts and shortcuts will apply again.",
			personalImmediate:
				"Available only in chats with the same immediate reaction, icon and label.",
			off: "Off",
			custom: "Custom shortcut",
			disabledShortcut: "Shortcut off",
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
