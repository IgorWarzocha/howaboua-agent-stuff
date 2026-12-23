// Which rule a tool call falls under.
import { createContext, Script } from "node:vm";
import { agentTool } from "@earendil-works/pi-roam/v1";
import { GuardianKind, type Rule } from "./contract.ts";
import { SHELL } from "./shell-tools.ts";

const MATCH_MS = 250;
const STRENGTH = { review: 1, ask: 2, block: 3 } as const;

/** Stands in for a shell call other plugins can't see (`shared/shell-check.ts`). */
export const CHECK_SHELL = agentTool(GuardianKind.name, "check-shell");

/** The call a rule is about: the shell call itself where this one only asks for it. */
export function realCall(call: Call): Call {
	const { input, name } = call.arguments;
	return call.name === CHECK_SHELL &&
		typeof name === "string" &&
		typeof input === "object" &&
		input !== null
		? { name, arguments: input as Call["arguments"] }
		: call;
}

export interface Call {
	readonly name: string;
	readonly arguments: Readonly<Record<string, unknown>>;
}

/** What a person or model judges: the command itself, or the tool's whole input. */
export function callText({ arguments: args, name }: Call): string {
	const fields = Object.hasOwn(SHELL, name) ? SHELL[name] : undefined;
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

/** Throws when a pattern takes too long: the text it runs on is the agent's. */
function matches(pattern: string, text: string): boolean {
	return new Script("new RegExp(pattern).test(text)").runInContext(
		createContext({ pattern, text }),
		{ timeout: MATCH_MS },
	) as boolean;
}

/** `*` in a rule's tool stands for anything. */
function named(tool: string, name: string): boolean {
	if (tool === "") return Object.hasOwn(SHELL, name);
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

/** The strictest action any rule asks for. A pattern that can't be tested counts as a match. */
export function actionFor(
	rules: readonly Rule[],
	call: Call,
): Rule["action"] | undefined {
	let strictest: Rule["action"] | undefined;
	let text: string | undefined;
	for (const { action, pattern, tool } of rules) {
		if (strictest && STRENGTH[action] <= STRENGTH[strictest]) continue;
		if (!named(tool, call.name)) continue;
		if (pattern) {
			text ??= callText(call);
			try {
				if (!matches(pattern, text)) continue;
			} catch {
				// Falls under the rule rather than past it.
			}
		}
		strictest = action;
	}
	return strictest;
}
