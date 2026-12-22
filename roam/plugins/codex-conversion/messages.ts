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
		preparingCell: "Preparing a cell",
		interruptedCell: "Cell interrupted",
		runningCell: "Running a cell",
		waited: "Waited for code cell",
		waiting: "Waiting for code cell",
		stopCell: "Requested a stop for the code cell",
		stoppingCell: "Stopping code cell",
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
		nativeAction: (action: string) => action,
		patch: "Edited files",
		patching: "Editing files",
		viewedMedia: "Viewed media",
		viewingMedia: "Viewing media",
		changedReasoning: "Changed reasoning effort",
		cellRunning: "Code cell still running",
		shellFinished: "Command finished",
		shellFailed: (code: number) => "Command failed · Exit " + code,
		shellLost: "Connection lost · Command outcome unknown",
		output: "Output",
		tickUse: "Use",
		tickConfigure: "Configure",
		groupGeneral: "General",
		toolExposure: "Tool exposure",
		toolScope:
			"Choose what PCC shows in the Code and Notebook prompt. Other plugins may still mention these tools.",
		refreshTools: "Refresh tools",
		loadingTools: "Loading tools…",
		toolSession: "Preview tools from",
		chooseSession: "Choose a session",
		noSessions: "Open a session in this workspace to preview its tools.",
		noToolAccess:
			"You need Configure access to the session’s agent to see its tools.",
		exposureGuide:
			"Direct shows the signature. Deferred lists the name. Hidden stays callable through api(). Disabled blocks calls from cells.",
		direct: "Direct",
		deferred: "Deferred",
		grouped: "Grouped",
		hidden: "Hidden",
		disabled: "Disabled",
		mixed: "Mixed",
		resetTools: "Reset changes",
		resetTool: (mode: string) => "Reset to " + mode,
		toolSearch: "Find a tool or action",
		clearSearch: "Clear search",
		noTools: "No matching tools",
		applyTools: (count: number) =>
			count === 1 ? "Change 1 tool" : "Change " + count + " tools",
		chooseMode: "Set mode",
		toolCost: (count: number, tokens: number) =>
			count + " tools · ~" + tokens + " prompt tokens for this list",
		toolActions: (count: number) => count + " actions",
		unavailableTools: "Saved for other registrations",
		changedTool: "Edited",
		groupOverrides: "Model overrides",
		executionMode: "Execution mode",
		executionModeLine:
			"Choose Code Mode or Notebook, or select Off to use another execution plugin.",
		executionModeCode: "Code Mode",
		executionModeNotebook: "Notebook",
		executionModeOff: "Off",
		allowShell: "Allow shell commands",
		allowShellLine:
			"Let the agent run commands like git status on the conversation’s machine. Turn this off to close active PCC shells and keep using other tools in Code and Notebook without direct shell access.",
		modelScope: "Model scope",
		modelScopeLine:
			"Automatic covers Codex and GPT models. If you use Code Mode or Notebook with All providers, you can turn off Roam’s Coding tools plugin. Keep it on for sessions that need native read, write, edit or bash.",
		modelScopeAll: "All providers",
		modelScopeAutomatic: "Automatic (Codex and GPT)",
		modelScopeSelected: "Selected models",
		compactGuidelines: "Compact system prompt",
		compactGuidelinesLine:
			"Use shorthand instead of plain English for Roam instructions, built-in tools and PCC guidance, even when execution is off.",
		autoReasoning: "Auto reasoning",
		autoReasoningLine:
			"Let models with mid-conversation effort support raise reasoning mid-task without breaking prompt cache, never below the starting level, then restore it when the run ends.",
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
