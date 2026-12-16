import { createRequire } from "node:module";

// Retained only so old session entries remain display-only during replay.
export const EXECUTION_MODE_SESSION_ENTRY =
	"pi-codex-conversion-execution-mode";

export type ExecutionMode =
	| "code"
	| "ts"
	| "vm"
	| "psychoscript"
	| "psychoscript-notebook";

export const DEFAULT_EXECUTION_MODE: ExecutionMode = "vm";

export const EXECUTION_MODE_LABELS = {
	vm: "VM Code",
	code: "Code",
	psychoscript: "Psychoscript Code",
	"psychoscript-notebook": "Psychoscript Notebook",
	ts: "TS Notebook",
} as const satisfies Record<ExecutionMode, string>;

export function executionModeIssue(mode: ExecutionMode): string | undefined {
	if (mode !== "psychoscript" && mode !== "psychoscript-notebook") return;
	const bun = process.versions["bun"];
	if (
		bun
			? bun.localeCompare("1.4.0", "en", { numeric: true }) < 0
			: Number.parseInt(process.versions.node, 10) < 24
	)
		return "Psychoscript requires Node.js 24+ or Bun 1.4+. Upgrade or choose VM Code in /codex.";
	try {
		createRequire(import.meta.url).resolve("psychoscript");
	} catch {
		return "Psychoscript is missing. Reinstall Pi Codex Conversion with optional dependencies or choose VM Code in /codex.";
	}
}

export function isNotebookExecutionMode(
	mode: ExecutionMode | "inactive" | undefined,
): mode is "ts" | "psychoscript-notebook" {
	return mode === "ts" || mode === "psychoscript-notebook";
}

export function isCodeBindingsExecutionMode(
	mode: ExecutionMode | "inactive" | undefined,
): mode is "vm" | "psychoscript" {
	return mode === "vm" || mode === "psychoscript";
}

export function isStatefulExecutionMode(
	mode: ExecutionMode | "inactive" | undefined,
): mode is Exclude<ExecutionMode, "code"> {
	return isNotebookExecutionMode(mode) || isCodeBindingsExecutionMode(mode);
}

export function executionModeFromLabel(label: string): ExecutionMode {
	for (const mode of Object.keys(EXECUTION_MODE_LABELS) as ExecutionMode[])
		if (EXECUTION_MODE_LABELS[mode] === label) return mode;
	return DEFAULT_EXECUTION_MODE;
}

export function normalizeExecutionMode(
	value: unknown,
): ExecutionMode | undefined {
	if (value === "notebook") return "ts";
	if (value === "js" || value === "normal") return "vm";
	if (value === "psycho") return "psychoscript";
	if (value === "psycho-notebook") return "psychoscript-notebook";
	return value === "code" ||
		value === "ts" ||
		value === "vm" ||
		value === "psychoscript" ||
		value === "psychoscript-notebook"
		? value
		: undefined;
}
