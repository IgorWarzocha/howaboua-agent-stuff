import { isNotebookExecutionMode } from "../../adapter/activation/execution-mode.ts";
import type { CodeModeExecutionKind } from "../execution/runtime.ts";
import { execSourceDescription } from "../../shared/execution-copy.ts";

export {
	DEFAULT_EXEC_OUTPUT_TOKENS,
	DEFAULT_EXEC_YIELD_MS,
	MAX_EXEC_OUTPUT_TOKENS,
	parseExecSource,
} from "../../shared/exec-source.ts";

export const VM_RESET_EXEC = '// @exec: {"reset": true}';

export function execDescription(
	kind: CodeModeExecutionKind,
	audioAvailable: boolean,
) {
	const confined =
		kind === "vm" ||
		kind === "psychoscript" ||
		kind === "psychoscript-notebook";
	const notebook = isNotebookExecutionMode(kind);
	const media = audioAvailable ? "image, audio" : "image";
	const globals = confined
		? `tools, text, ${media}, notify, generatedImage, store, load, exit, console, ALL_TOOLS`
		: `tools, text, ${media}, generatedImage, store, load, exit, setTimeout, clearTimeout, ALL_TOOLS`;
	return execSourceDescription(
		notebook ? "TypeScript" : "JavaScript",
		(confined ? "" : " or notify(value)") + "\nGlobals: " + globals,
		notebook,
	);
}

export function scriptErrorStatus(message: string) {
	return /^(?:[A-Za-z]*Error:|Uncaught )/.test(message)
		? message
		: "Script error: " + message;
}

export { notebookRerun } from "../../shared/notebook-cells.ts";
