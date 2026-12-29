// Carries a server's questions to the person and their answers back.
import type { JsonObject, RequestId } from "@earendil-works/pi-roam/v1";
import { checkValue } from "@earendil-works/pi-roam/v1";
import type { RequestSettledValue } from "@earendil-works/pi-roam/v1/worker";
import type { McpCallRound } from "../contract.ts";
import {
	answerFor,
	type Question,
	questionOf,
	QuestionRequest,
} from "../requests.ts";

/** The questions of one round, asked one after another. Kept while a call waits. */
export interface Asking {
	readonly [key: string]: unknown;
	readonly open: { readonly key: string; readonly params: JsonObject }[];
	readonly answers: { readonly [key: string]: JsonObject };
	readonly request?: RequestId;
}

export function asking(
	requests: Extract<McpCallRound, { kind: "input" }>["requests"],
): Asking {
	const open: { key: string; params: JsonObject }[] = [];
	const answers: Record<string, JsonObject> = {};
	for (const [key, { method, params }] of Object.entries(requests)) {
		if (method === "elicitation/create")
			open.push({ key, params: (params ?? {}) as JsonObject });
		// Deprecated, but harmless to answer: nothing is shared.
		else if (method === "roots/list") answers[key] = { roots: [] };
		else
			throw new Error(`The server asked for ${method}, which isn't supported`);
	}
	return { open, answers };
}

/** Takes a settled request's answer for the question asked last. */
export function answered(
	state: Asking,
	question: Question,
	settled: RequestSettledValue,
): Asking {
	const [current, ...open] = state.open;
	if (!current) return state;
	let answer: JsonObject = { action: "cancel" };
	if (settled.status === "declined") answer = { action: "decline" };
	else if (
		settled.status === "resolved" &&
		checkValue(QuestionRequest.answer, settled.result) === undefined
	)
		answer = answerFor(
			questionOf(question),
			settled.result as Parameters<typeof answerFor>[1],
		) as JsonObject;
	return { open, answers: { ...state.answers, [current.key]: answer } };
}
