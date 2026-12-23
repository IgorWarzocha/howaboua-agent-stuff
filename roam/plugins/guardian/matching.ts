// Which rule a tool call falls under.
import { createContext, Script } from "node:vm";
import { agentTool } from "@earendil-works/pi-roam/v1";
import { GuardianKind, type Rule } from "./contract.ts";
import { type Call, candidatesFor } from "./shared/rules.ts";

const MATCH_MS = 250;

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

/** A pattern that takes too long counts as a match: the text it runs on is the agent's. */
function matches([pattern, text]: readonly [string, string]): boolean {
	try {
		return new Script("new RegExp(pattern).test(text)").runInContext(
			createContext({ pattern, text }),
			{ timeout: MATCH_MS },
		) as boolean;
	} catch {
		return true;
	}
}

export function actionFor(
	rules: readonly Rule[],
	call: Call,
): Rule["action"] | undefined {
	return candidatesFor(rules, call).find(({ tests }) => tests.every(matches))
		?.action;
}
