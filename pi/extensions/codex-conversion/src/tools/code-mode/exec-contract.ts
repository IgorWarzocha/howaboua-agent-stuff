import { isNotebookExecutionMode } from "../../adapter/activation/execution-mode.ts";
import type { CodeModeExecutionKind } from "../execution/runtime.ts";
import { execSourceDescription } from "../../shared/execution-copy.ts";

export const CODE_MODE_EXEC_GRAMMAR = String.raw`
start: pragma_source | plain_source
pragma_source: PRAGMA_LINE NEWLINE SOURCE
plain_source: SOURCE

PRAGMA_LINE: /[ \t]*\/\/ @exec:[^\r\n]*/
NEWLINE: /\r?\n/
SOURCE: /[\s\S]+/
`;

export const CODE_MODE_EXEC_CONSTRAINED_SAMPLING = {
	type: "grammar",
	variants: { openai_lark: CODE_MODE_EXEC_GRAMMAR },
} as const;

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
		notebook,
		(confined ? "" : " or notify(value)") + "\nGlobals: " + globals,
	);
}

export function scriptErrorStatus(message: string) {
	return /^(?:[A-Za-z]*Error:|Uncaught )/.test(message)
		? message
		: "Script error: " + message;
}

export { notebookRerun } from "../../shared/notebook-cells.ts";
