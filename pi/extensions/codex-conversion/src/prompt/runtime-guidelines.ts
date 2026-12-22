import {
	isNotebookExecutionMode,
	type ExecutionMode,
} from "../adapter/activation/execution-mode.ts";
import { cellGuidelines } from "../shared/execution-copy.ts";
import type { PiSystemPromptOptions } from "./build-system-prompt.ts";

const PI_DEFAULT_GUIDELINES = new Set([
	"Use bash for file operations like ls, rg, find",
	"Be concise in your responses",
	"Show file paths clearly when working with files",
]);

export function formatRuntimeGuidelines(
	options: PiSystemPromptOptions,
	config: {
		executionMode: ExecutionMode;
		heavySystemPromptOverwrite: boolean;
		replacePiScaffold: boolean;
		piPackageRoot?: string;
		shell?: string | undefined;
		nestedTools: readonly string[];
		customization: string;
	},
): string {
	const {
		executionMode,
		heavySystemPromptOverwrite,
		replacePiScaffold,
		shell,
		piPackageRoot,
	} = config;
	const active = new Set(options.selectedTools);
	const rules: string[] = [];
	const add = (plain: string, compact: string) =>
		rules.push(heavySystemPromptOverwrite ? compact : plain);

	if (replacePiScaffold)
		rules.push(
			...options.selectedTools
				.filter((name) => !options.hiddenTools.includes(name))
				.flatMap((name) => options.toolGuidelines[name] ?? []),
			...options.promptGuidelines,
		);
	if (
		active.has("exec") &&
		active.has("wait") &&
		(!isNotebookExecutionMode(executionMode) || active.has("notebook"))
	) {
		for (const [plain, compact] of cellGuidelines({
			notebook: isNotebookExecutionMode(executionMode),
			persistent: executionMode !== "code",
			shell: config.nestedTools.includes("exec_command"),
		}))
			add(plain, compact);
	}
	if (piPackageRoot)
		rules.push(
			`Customizing this setup or its extensions→list ${piPackageRoot} before implementing`,
		);
	if (shell) {
		const name = shell.replace(/\\/g, "/").split("/").pop()?.toLowerCase();
		if (name === "fish" || name === "fish.exe") {
			add(
				`The shell is ${shell}. Follow fish syntax: assign variables with set name val (not name=val), read exit status from $status (not $?), and pass literal multiline text with single-quoted strings or printf instead of heredocs.`,
				`Shell=${shell}; set name val (not name=val); exit status→$status (not $?); no heredocs→single-quoted strings or printf`,
			);
		} else if (
			name === "pwsh" ||
			name === "pwsh.exe" ||
			name === "powershell" ||
			name === "powershell.exe"
		) {
			const winPs = name === "powershell" || name === "powershell.exe";
			add(
				`The shell is ${shell}. Follow PowerShell syntax: pass literal text via single quotes or single-quoted here-strings (@'...'@), not <<'EOF' or JSON.stringify(); check native exit codes with $LASTEXITCODE (not boolean $?)${winPs ? "; use curl.exe instead of the curl alias" : ""}.`,
				`Shell=${shell}; literal text→single quotes or @'...'@ (not <<'EOF'/JSON.stringify()); native exit code→$LASTEXITCODE (not $?)${winPs ? "; curl.exe not curl" : ""}`,
			);
		} else if (name === "cmd" || name === "cmd.exe") {
			add(
				`The shell is ${shell}. Follow cmd syntax: single quotes and heredocs are unsupported, check exit status with %ERRORLEVEL%, and pass complex or multiline text via files or stdin.`,
				`Shell=${shell}; no single quotes/heredocs; exit status→%ERRORLEVEL%; complex text→files or stdin`,
			);
		} else {
			const zsh = name === "zsh" || name === "zsh.exe";
			add(
				`The shell is ${shell}. Follow its syntax and quoting rules. Pass literal text with backticks, $, or quotes via single quotes or a single-quoted heredoc (<<'EOF'), not JSON.stringify() double quotes.${zsh ? " Quote globs and URLs containing *, ?, or [...] so unmatched patterns do not fail. Capture the exit status with rc=$?." : ""}`,
				`Shell=${shell}; literal text with backticks/$/quotes→single quotes or <<'EOF', not JSON.stringify()${zsh ? "; quote globs/URLs (*,?,[...]); exit status→rc=$?" : ""}`,
			);
		}
	}
	if (config.customization) rules.push(config.customization);
	return [
		...new Set(
			rules
				.map((rule) => rule.trim())
				.filter(
					(rule) =>
						rule &&
						(!replacePiScaffold ||
							!PI_DEFAULT_GUIDELINES.has(rule.replace(/\.$/, ""))),
				),
		),
	].join("\n");
}
