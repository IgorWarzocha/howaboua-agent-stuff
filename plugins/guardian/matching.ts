// Which rule a tool call falls under, evaluated per subject and per layer.
import { createHash } from "node:crypto";
import { createContext, Script } from "node:vm";
import { agentTool } from "@earendil-works/pi-roam/v1";
import {
	type GuardianId,
	GuardianKind,
	type Reviewer,
	type Rule,
} from "./contract.ts";
import type {
	ActionClassifier,
	SemanticAction,
} from "./shared/roam-guardian-policy/policy.ts";
import { type Call, callText, runsShell } from "./shared/rules.ts";

const MATCH_MS = 250;

/** Stands in for a shell call other plugins can't see (`shared/roam-pcc/shell-check.ts`). */
export const CHECK_SHELL = agentTool(GuardianKind.name, "check-shell");

export interface RuleLayer {
	readonly thing: GuardianId;
	readonly rules: readonly Rule[];
	readonly reviewer: Reviewer;
}

interface MatchResult {
	readonly action: "block" | "ask" | "review";
	readonly layer: RuleLayer;
	readonly rule: Rule;
	readonly matchedSubject: "raw" | "semantic";
	readonly semantic?: SemanticAction;
	readonly allowanceKey: string;
}

interface EvaluationResult {
	readonly block?: MatchResult;
	readonly asks: readonly MatchResult[];
	readonly reviews: readonly MatchResult[];
	readonly semantics: readonly SemanticAction[];
}

type SessionAllowanceCheck = (allowanceKey: string) => boolean;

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

function named(tool: string, name: string, allowShell: boolean): boolean {
	if (tool === "") return allowShell && runsShell(name);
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

/** A pattern that takes too long counts as a match: the text it runs on is the agent's. */
function matches(pattern: string, text: string): boolean {
	if (!pattern) return true;
	try {
		return new Script("new RegExp(pattern).test(text)").runInContext(
			createContext({ pattern, text }),
			{ timeout: MATCH_MS },
		) as boolean;
	} catch {
		return true;
	}
}

function sha256(value: string): string {
	return createHash("sha256").update(value).digest("hex");
}

function ruleFingerprint(rule: Rule): string {
	return sha256(`${rule.tool}\0${rule.pattern}\0${rule.action}`);
}

function targetKeyFor(
	call: Call,
	text: string,
	matchedSubject: "raw" | "semantic",
	semantic?: SemanticAction,
): string {
	if (matchedSubject === "semantic" && semantic) {
		return JSON.stringify([semantic.action, semantic.target, call.name, text]);
	}
	// Exact command/argument text only — a session yes counts only for what the person saw.
	return runsShell(call.name) ? `shell:${text}` : `tool:${call.name}:${text}`;
}

function allowanceKeyFor(
	thing: GuardianId,
	rule: Rule,
	targetKey: string,
): string {
	return sha256(`${thing}\0${rule.id}\0${ruleFingerprint(rule)}\0${targetKey}`);
}

function classifyCall(
	classifiers: readonly ActionClassifier[],
	call: Call,
	conversation?: string,
): SemanticAction[] {
	const found: SemanticAction[] = [];
	for (const classifier of classifiers) {
		if (!classifier.tools.includes(call.name)) continue;
		try {
			for (const item of classifier.classify(
				call.name,
				call.arguments,
				conversation,
			)) {
				if (item && typeof item.action === "string" && item.action)
					found.push(item);
			}
		} catch {
			// A failing classifier must never disable raw Guardian gating.
		}
	}
	return found;
}

interface Subject {
	readonly kind: "raw" | "semantic";
	readonly name: string;
	readonly text: string;
	readonly targetKey: string;
	readonly semantic?: SemanticAction;
}

function ruleMatchesSubject(rule: Rule, subject: Subject): boolean {
	return (
		named(rule.tool, subject.name, subject.kind === "raw") &&
		matches(rule.pattern, subject.text)
	);
}

/**
 * Evaluates ONE Guardian layer against ONE subject (`raw` or a single `SemanticAction`).
 * Within `(layer, subject)`: `block > allow > ask > review`.
 * Per-subject isolation ensures an `allow` on one action in a batch can never excuse another action.
 */
function evaluateLayerForSubject(
	layer: RuleLayer,
	subject: Subject,
	isSessionAllowed?: SessionAllowanceCheck,
): {
	readonly block?: MatchResult;
	readonly asks: readonly MatchResult[];
	readonly reviews: readonly MatchResult[];
} {
	const asks: MatchResult[] = [];
	const reviews: MatchResult[] = [];
	let allowed = false;

	for (const rule of layer.rules) {
		if (!ruleMatchesSubject(rule, subject)) continue;
		if (rule.action === "block") {
			return {
				block: {
					action: "block",
					layer,
					rule,
					matchedSubject: subject.kind,
					...(subject.semantic ? { semantic: subject.semantic } : {}),
					allowanceKey: "",
				},
				asks: [],
				reviews: [],
			};
		}
		if (rule.action === "allow") {
			allowed = true;
			continue;
		}
		if (rule.action === "ask") {
			const key = allowanceKeyFor(layer.thing, rule, subject.targetKey);
			if (isSessionAllowed?.(key)) continue;
			asks.push({
				action: "ask",
				layer,
				rule,
				matchedSubject: subject.kind,
				...(subject.semantic ? { semantic: subject.semantic } : {}),
				allowanceKey: key,
			});
		} else if (rule.action === "review") {
			reviews.push({
				action: "review",
				layer,
				rule,
				matchedSubject: subject.kind,
				...(subject.semantic ? { semantic: subject.semantic } : {}),
				allowanceKey: "",
			});
		}
	}

	if (allowed) return { asks: [], reviews: [] };
	if (asks.length > 0) return { asks, reviews: [] };
	return { asks: [], reviews };
}

/**
 * Evaluates stacked Guardian layers across the raw call and every classified semantic action.
 * Across layers and across subjects, `block` short-circuits immediately and ALL unsatisfied
 * `ask` / `review` matches are collected so multi-action batches never hide a matched action.
 */
export function evaluateCall(
	layers: readonly RuleLayer[],
	classifiers: readonly ActionClassifier[],
	call: Call,
	isSessionAllowed?: SessionAllowanceCheck,
	conversation?: string,
): EvaluationResult {
	const semantics = classifyCall(classifiers, call, conversation);
	const rawText = callText(call);
	const subjects: Subject[] = [
		{
			kind: "raw",
			name: call.name,
			text: rawText,
			targetKey: targetKeyFor(call, rawText, "raw"),
		},
		...semantics.map((semantic): Subject => {
			const text = semantic.target || semantic.summary || rawText;
			return {
				kind: "semantic",
				name: semantic.action,
				text,
				targetKey: targetKeyFor(call, rawText, "semantic", semantic),
				semantic,
			};
		}),
	];

	const asks: MatchResult[] = [];
	const reviews: MatchResult[] = [];
	for (const layer of layers) {
		for (const subject of subjects) {
			const result = evaluateLayerForSubject(layer, subject, isSessionAllowed);
			if (result.block) {
				return { block: result.block, asks: [], reviews: [], semantics };
			}
			asks.push(...result.asks);
			reviews.push(...result.reviews);
		}
	}
	return { asks, reviews, semantics };
}

/** Builds the combined human-readable approval summary across all matched actions without hiding any batch step. */
export function approvalSummaryFor(
	matches: readonly MatchResult[],
	semantics: readonly SemanticAction[],
): string {
	const includeAll =
		matches.some((item) => item.matchedSubject === "raw") ||
		matches.every((item) => !item.semantic);
	const source = includeAll
		? semantics
		: matches.flatMap((item) => (item.semantic ? [item.semantic] : []));
	const unique: string[] = [];
	const seen = new Set<string>();
	for (const item of source) {
		const text = item.summary.trim();
		if (!text || seen.has(text)) continue;
		seen.add(text);
		unique.push(text);
	}
	return unique.join("; ").slice(0, 500);
}
