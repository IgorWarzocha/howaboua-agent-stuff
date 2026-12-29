// Which rule a tool call falls under.
export type Action = "block" | "ask" | "review";

export interface Rule {
	/** `""` for shell commands, whichever tool runs them. `*` stands for anything. */
	readonly tool: string;
	/** A regular expression for the command or the tool's whole input. */
	readonly pattern?: string;
	/** Regular expressions for single arguments, which must all match. */
	readonly args?: Readonly<Record<string, string>>;
	readonly action: Action;
}

export interface Call {
	readonly name: string;
	readonly arguments: Readonly<Record<string, unknown>>;
}

/** A rule for this tool, and the pattern and text pairs it still depends on. */
export interface Candidate {
	readonly action: Action;
	readonly tests: readonly (readonly [pattern: string, text: string])[];
}

const STRENGTH = { review: 1, ask: 2, block: 3 } as const;

/** What runs or feeds a shell, and where its text is. */
const SHELL: Readonly<Record<string, readonly string[]>> = {
	bash: ["command"],
	shell: ["command", "cmd"],
	exec_command: ["cmd", "command"],
	write_stdin: ["chars"],
	pi__terminals__tools__open: ["command"],
	pi__terminals__tools__send: ["keys"],
};

export const runsShell = (tool: string) => Object.hasOwn(SHELL, tool);

/** What a person or model judges: the command itself, or the tool's whole input. */
export function callText({ arguments: args, name }: Call): string {
	const fields = runsShell(name) ? SHELL[name] : undefined;
	const command = fields
		?.flatMap((field) => {
			const text = args[field];
			// Keys typed one after another make one line.
			return Array.isArray(text) ? [text.join("")] : [text];
		})
		.filter((text) => typeof text === "string")
		.join("\n");
	return command || JSON.stringify(args, null, 2);
}

function named(tool: string, name: string): boolean {
	if (tool === "") return runsShell(name);
	const [start = "", ...rest] = tool.split("*");
	if (rest.length === 0) return tool === name;
	const end = rest.pop() ?? "";
	if (!name.startsWith(start) || !name.endsWith(end)) return false;
	let at = start.length;
	for (const part of rest) {
		const found = name.indexOf(part, at);
		if (found < 0) return false;
		at = found + part.length;
	}
	return at + end.length <= name.length;
}

/** Strictest first, so the first whose tests all match decides. */
export function candidatesFor(rules: readonly Rule[], call: Call): Candidate[] {
	let text: string | undefined;
	const found: Candidate[] = [];
	for (const { action, args = {}, pattern, tool } of rules) {
		if (!named(tool, call.name)) continue;
		const tests: [string, string][] = [];
		if (pattern) tests.push([pattern, (text ??= callText(call))]);
		let present = true;
		for (const [key, expected] of Object.entries(args)) {
			const value = Object.hasOwn(call.arguments, key)
				? call.arguments[key]
				: undefined;
			if (typeof value === "string") tests.push([expected, value]);
			else present = false;
		}
		if (present) found.push({ action, tests });
	}
	found.sort((a, b) => STRENGTH[b.action] - STRENGTH[a.action]);
	const certain = found.findIndex(({ tests }) => tests.length === 0);
	return certain < 0 ? found : found.slice(0, certain + 1);
}
