// Texts people read in howaboua.pcc.

import { pccPlugin } from "./plugin.ts";

export const messages = pccPlugin.messages({
	en: {
		kindTitle: "PCC",
		timeNotice: (time: string) => "Time reminder · " + time + " UTC",
		ranCell: "Ran a cell",
		ranCells: (count: number, place: "first" | "later") =>
			(place === "first" ? "Ran " : "ran ") +
			(count === 1 ? "a cell" : count + " cells"),
		waits: (count: number, place: "first" | "later") =>
			(place === "first" ? "Checked " : "checked ") +
			(count === 1 ? "a cell" : count + " cells"),
		notebooks: (count: number, place: "first" | "later") =>
			(place === "first" ? "Used " : "used ") +
			(count === 1 ? "a notebook" : "notebook controls " + count + " times"),
		runningCell: "Running a cell",
		waited: "Waited for cell",
		waiting: "Waiting for cell",
		stopCell: "Stop requested for cell",
		notebook: "Notebook",
		notebookUnavailable: "Notebook unavailable",
		noNotebook: "No notebook yet",
		noCells: "No cells yet",
		bindings: "Bindings",
		privateBook: "Private notebook",
		pinnedBinding: "Pinned",
		cellEdited: "Edited",
		resultPending: "Result pending",
		showCells: "Show cells",
		cellCancelled: "Cancelled",
		cellInterrupted: "Interrupted",
		patch: "Applied patch",
		patching: "Applying patch",
		yielded: (id: string) => "Cell " + id + " yielded",
		calls: (count: number, failed: number) =>
			count + " calls" + (failed ? ", " + failed + " failed" : ""),
		shell: (id: number) => "Shell " + id,
		shellRunning: (id: number) => "Shell " + id + " running",
		shellStop: (id: number) => "Stop requested for shell " + id,
		more: (count: number) => count + " more",
		output: "Output",
		exit: (code: number) => "Exit " + code,
		failed: "Failed",
		incomplete: "Change list incomplete",
		tickUse: "Use",
		tickConfigure: "Configure",
		groupGeneral: "General",
		groupOverrides: "Model overrides",
		executionMode: "Execution mode",
		executionModeLine:
			"Choose the bundled Psychoscript runtime for composing tools, or turn it off to use another execution plugin.",
		executionModeCode: "Psychoscript Code",
		executionModeNotebook: "Psychoscript Notebook",
		executionModeOff: "Off",
		allowShell: "Allow shell tools",
		allowShellLine:
			"Run exec_command and write_stdin on the conversation’s machine in Code and Notebook.",
		modelScope: "Model scope",
		modelScopeLine:
			"Choose which models receive PCC tools and guidelines. Automatic covers Codex and GPT models.",
		modelScopeAll: "All providers",
		modelScopeAutomatic: "Automatic (Codex and GPT)",
		modelScopeSelected: "Selected models",
		compactGuidelines: "Compact system prompt",
		compactGuidelinesLine:
			"Use shorthand instead of plain English for Roam instructions, built-in tools and PCC guidance, even when execution is off.",
		autoReasoning: "Auto reasoning",
		autoReasoningLine:
			"Let models with mid-conversation effort support raise reasoning mid-task without breaking prompt cache, never below the starting level, then restore it when the run ends.",
		toolDetails: "Tool details",
		toolDetailsLine:
			"Inline cells show calls in Minimal, short output in Compact, and code too in Preview. Open Steps for full details.",
		minimal: "Minimal",
		compact: "Compact",
		preview: "Preview",
		toolRenaming: "Custom tool labels",
		toolRenamingLine:
			"Show command and file names instead of registered tool names in cell activity.",
		viewImageFallback: "Image description fallback",
		viewImageFallbackLine:
			"For text-only models, send still images to the selected provider for description. Charges may apply.",
		imageDescriptionModel: "Image description model",
		imageDescriptionHint:
			"Enter provider/modelId and press Enter to save. Submit an empty value to clear.",
		timeReminder: "Current time reminders",
		timeReminderLine:
			"Append periodic UTC time notices before model requests (never starts a turn on its own).",
		timeReminderOff: "Off",
		timeReminderMinutesValue: (minutes: number) => `${minutes} min`,
		overridesNote:
			"Override model scope for specific provider/modelId entries. Removing an entry follows model scope.",
		overrideAdd: "Add override",
		overrideAddPlaceholder: "provider/modelId",
		overrideOn: "On",
		overrideOff: "Off",
		overrideRemove: "Remove (follow scope)",
		overrideInvalid: "Use provider/modelId format without spaces.",
	},
});
