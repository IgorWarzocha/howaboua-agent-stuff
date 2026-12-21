// Texts people read in howaboua.pcc.

import { pccPlugin } from "./plugin.ts";

export const messages = pccPlugin.messages({
	en: {
		kindTitle: "PCC",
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
		groupExecution: "Execution",
		groupTools: "Tools",
		groupMedia: "Media",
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
		yieldMs: "Cell yield timeout",
		yieldMsLine:
			"How long exec waits before returning a running cell ID for wait.",
		yieldSecondsValue: (seconds: number) => `${seconds} s`,
		yieldMsValue: (ms: number) => `${ms} ms`,
		modelScope: "Model scope",
		modelScopeLine:
			"Choose which models receive PCC tools and guidelines. Automatic covers Codex and GPT models.",
		modelScopeAll: "All providers",
		modelScopeAutomatic: "Automatic (Codex and GPT)",
		modelScopeSelected: "Selected models",
		applyPatch: "Enable apply_patch",
		applyPatchLine:
			"Codex-style patch tool for targeted file additions, updates, moves, and deletions.",
		guidelines: "Runtime guidelines",
		guidelinesLine:
			"Add static Codex workflow, execution mode, and shell formatting guidance referencing view_media.",
		compactGuidelines: "Compact system prompt",
		compactGuidelinesLine:
			"Use shorthand instead of plain English for Roam instructions, built-in tools and PCC guidance, even when execution is off.",
		autoReasoning: "Auto reasoning",
		autoReasoningLine:
			"Let models with mid-conversation effort support raise reasoning mid-task without breaking prompt cache, never below the starting level, then restore it when the run ends.",
		viewMedia: "Enable view_media",
		viewMediaLine:
			"Inspect local images, audio recordings, and videos using ffmpeg/ffprobe and image fitting.",
		blockImages: "Block image reading",
		blockImagesLine:
			"Replace image payloads and video frames from view_media with a text notice.",
		ffmpegPath: "ffmpeg path",
		ffmpegPathLine: "Custom ffmpeg binary path (leave blank to use PATH).",
		ffprobePath: "ffprobe path",
		ffprobePathLine: "Custom ffprobe binary path (leave blank to use PATH).",
		defaultBinary: "PATH default",
		timeReminder: "Current time reminders",
		timeReminderLine:
			"Append periodic UTC time notices during active tool work (never starts a turn on its own).",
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
