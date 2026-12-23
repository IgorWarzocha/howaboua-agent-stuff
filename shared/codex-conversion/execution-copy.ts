type Copy = readonly [plain: string, compact: string];

/** Psychoscript cells. Types are syntax only. */
export const PSYCHOSCRIPT_ENVIRONMENT: Copy = [
	"exec uses one confined TypeScript session for the conversation. Types are erased, not checked. Top-level declarations persist across cells and may be redeclared. Large idle bindings spill to disk automatically. Enums, decorators, imports, Node, fetch and timers are unavailable",
	"exec=one confined TS session; types erased, unchecked; top-level bindings persist and may redeclare; large idle bindings spill to disk; no enum/decorators/imports/Node/fetch/timers",
];

/** Source rules every exec description repeats, whichever globals the host supplies. */
export function execSourceDescription(
	language: "TypeScript" | "JavaScript",
	globals: string,
) {
	return (
		`Raw ${language} source ONLY for computation and tool calls. No Markdown fences
Optional first line: // @exec: {"yield_time_ms": 10000, "max_output_tokens": 1000}
Defaults: 30000 ms, 10000 tokens
MUST await all tools.* calls. Bare values discarded. Emit via text(value), content(value) for {type} blocks` +
		globals
	);
}

export function cellGuidelines({
	typescript,
}: {
	typescript: boolean;
}): Copy[] {
	const language = typescript ? "TypeScript" : "JavaScript";
	const short = typescript ? "TS" : "JS";
	return [
		["You may reuse verified bindings.", "Reuse verified bindings only"],
		[
			`Bind complex strings before calling tools from ${language}. Avoid template literals when content has backticks, escapes, or interpolation; use a line array or non-colliding quotes. Check quotes, commas, and closing delimiters before sending.`,
			`${short} calls: bind complex strings first; avoid template literals when content has backticks, escapes, or interpolation→line array or non-colliding quotes; check quotes, commas, delimiters`,
		],
		[
			`Use ${language} for computation, data transformation, and tool orchestration. Combine related calls and branch or loop on their results. Use text() to show the outcome, a blocker, or a decision needed.`,
			`${short}→compute, transform, orchestrate tools; batch related calls, branch/loop on results; text()→outcome, blocker or decision`,
		],
	];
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
