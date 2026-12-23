type Copy = readonly [plain: string, compact: string];

export const PSYCHOSCRIPT_ENVIRONMENT: Copy = [
	"exec uses one confined JavaScript session for the conversation. Top-level declarations persist across cells and may be redeclared. Large idle bindings spill to disk automatically. Node, imports, fetch, and timers are unavailable",
	"exec=one confined JS session; top-level bindings persist and may redeclare; large idle bindings spill to disk; no Node/imports/fetch/timers",
];
export const PSYCHOSCRIPT_NOTEBOOK_ENVIRONMENT: Copy = [
	"exec runs confined erasable TypeScript in a persistent session with durable checkpoints and automatic cold-binding disk offloading. Type annotations, interfaces, and generics are erased; enum, decorators, imports, Node, and fetch are unavailable. Top-level declarations may be redeclared",
	"exec=confined erasable TS in persistent session; durable checkpoints + auto disk offload; top-level bindings may redeclare; no enum/decorators/imports/Node/fetch",
];

/** Pi Roam runs one engine. Types are syntax only. */
export const ROAM_CELL_ENVIRONMENT: Copy = [
	"exec uses one confined TypeScript session for the conversation. Types are erased, not checked. Top-level declarations persist across cells and may be redeclared. Large idle bindings spill to disk automatically. Enums, decorators, imports, Node, fetch and timers are unavailable",
	"exec=one confined TS session; types erased, unchecked; top-level bindings persist and may redeclare; large idle bindings spill to disk; no enum/decorators/imports/Node/fetch/timers",
];

/** Source rules every exec description repeats, whichever globals the host supplies. */
export function execSourceDescription(
	language: "TypeScript" | "JavaScript",
	globals: string,
	notebook = false,
) {
	return (
		`Raw ${language} source ONLY for computation and tool calls. No Markdown fences
Optional first line: // @exec: {"yield_time_ms": 10000, "max_output_tokens": 1000}
Defaults: 30000 ms, 10000 tokens
MUST await all tools.* calls. Bare values discarded. Emit via text(value), content(value) for {type} blocks` +
		globals +
		(notebook
			? '\nPrivate session only: // @exec: {"isolated":true}; concurrent from last checkpoint; shared vars unchanged. Named notebook: // notebook:run 1 alone reruns cell 1'
			: "")
	);
}

export function cellGuidelines({
	notebook,
	persistent,
	shell,
	typescript = notebook,
}: {
	notebook: boolean;
	persistent: boolean;
	shell: boolean;
	typescript?: boolean;
}): Copy[] {
	const language = typescript ? "TypeScript" : "JavaScript";
	const short = typescript ? "TS" : "JS";
	const rules: Copy[] = [];
	if (persistent)
		rules.push([
			"You may reuse verified bindings.",
			"Reuse verified bindings only",
		]);
	rules.push(
		[
			`Bind complex strings before calling tools from ${language}. Avoid template literals when content has backticks, escapes, or interpolation; use a line array or non-colliding quotes. Check quotes, commas, and closing delimiters before sending.`,
			`${short} calls: bind complex strings first; avoid template literals when content has backticks, escapes, or interpolation→line array or non-colliding quotes; check quotes, commas, delimiters`,
		],
		[
			`Use ${language} for computation, data transformation, and tool orchestration. Combine related calls and branch or loop on their results. Use text() to show the outcome, a blocker, or a decision needed.`,
			`${short}→compute, transform, orchestrate tools; batch related calls, branch/loop on results; text()→outcome, blocker or decision`,
		],
	);
	if (!notebook) return rules;
	rules.push([
		"Use notebook({}) for private state and named worktree notebooks. Clean up temporary bindings when the task is done.",
		"Private state/named worktree notebooks→notebook({}); task done→clean up temporary bindings",
	]);
	if (shell)
		rules.push([
			"Keep canonical artifacts in files. Pass shell state between exec_command calls through files or arguments.",
			"Canonical artifacts→files; shell state across exec_command→files or args",
		]);
	rules.push([
		"Run ordinary cells serially. Inspect state after an error before retrying. After a restart, recreate any reported unsaved values.",
		"Ordinary cells→serial; error→inspect state before retry; restart→recreate reported unsaved values",
	]);
	return rules;
}

export function shellGuidance(compact: boolean, nested = false): string {
	const tool = nested ? "tools.write_stdin" : "write_stdin";
	if (compact)
		return `Exit auto-reported. Don’t poll. ${tool}: read/send/stop${nested ? " (session_id, not wait)" : ""}.`;
	return `Exit is reported automatically, even when idle. Don’t poll. Use ${tool} with session_id to read output, send input or stop the process (terminate: true).${nested ? " Don’t pass a shell ID to wait." : ""}`;
}

export function formatRunningShellGuidance(
	sessionIds: readonly number[],
	compact: boolean,
): string {
	const label = sessionIds.length === 1 ? "Session" : "Sessions";
	return `${label} ${sessionIds.join(", ")} running. ${shellGuidance(compact, true)}`;
}
