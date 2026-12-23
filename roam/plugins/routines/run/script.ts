// What a routine's script gets and gives back, and how it is put into one cell.

/** How a run ended: nothing to say, a message shown as it is, or something the agent has to look at. */
type Ending =
	| { readonly kind: "quiet" }
	| { readonly kind: "post"; readonly text: string }
	| { readonly kind: "wake"; readonly text: string }
	| { readonly kind: "failed"; readonly error: string };

export type ScriptRun = {
	readonly ending: Ending;
	/** What the script keeps for its next run, as JSON text. Absent: it keeps what it had. */
	readonly memory?: string;
	/** It has nothing left to do and never runs again. */
	readonly done?: boolean;
};

const MARK = "routine-result:";
const TIMEOUT_MS = 5 * 60_000;
const MAX_MEMORY = 64 * 1024;

/** The tool that runs cells: PCC's when it is on, otherwise Roam's own Code Mode. */
export type CellTool = "exec" | "codemode";

/** One cell that calls the script with its memory (JSON text). The line breaks keep a trailing comment in the script harmless. */
export function cellSource(tool: CellTool, script: string, memory: string) {
	const call = `await (async (memory) => {\n${script}\n})(${memory})`;
	const said = `"${MARK}" + JSON.stringify((${call}) ?? {})`;
	return tool === "exec"
		? `// @exec: {"yield_time_ms": ${TIMEOUT_MS}, "max_output_tokens": 30000}\ntext(${said});`
		: `return ${said};`;
}

export function readRun(output: string, isError: boolean): ScriptRun {
	const failed = (error: string): ScriptRun => ({
		ending: { kind: "failed", error: error.trim().slice(0, 4_000) },
	});
	// Code Mode puts its own report around the error.
	if (isError)
		return failed(
			output
				.replace(/^[\s\S]*?Script error:\n/, "")
				.replace(/\n+No tool calls were made\.\s*$/, "") || "The script failed",
		);
	const at = output.lastIndexOf(MARK);
	if (at === -1) return failed(output || "The script did not finish");
	let result: unknown;
	try {
		result = JSON.parse(output.slice(at + MARK.length));
	} catch {
		return failed("The script returned too much");
	}
	if (typeof result !== "object" || result === null || Array.isArray(result))
		return failed(
			"The script has to return { post, wake, memory, done } or nothing",
		);
	const { post, wake, memory, done } = result as Record<string, unknown>;
	const text = memory === undefined ? undefined : JSON.stringify(memory);
	if (text && text.length > MAX_MEMORY)
		return failed("memory is over 64 KB. Keep ids or dates, not whole pages");
	const kept = {
		...(text === undefined ? {} : { memory: text }),
		...(done === true ? { done } : {}),
	};
	for (const [kind, said] of [
		["wake", wake],
		["post", post],
	] as const) {
		if (said === undefined || said === null || said === "") continue;
		if (typeof said !== "string") return failed(`${kind} has to be text`);
		return { ending: { kind, text: said }, ...kept };
	}
	return { ending: { kind: "quiet" }, ...kept };
}
