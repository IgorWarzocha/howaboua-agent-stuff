import { randomUUID } from "node:crypto";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type {
	ExtensionAPI,
	ExtensionContext,
	SessionEntry,
} from "@earendil-works/pi-coding-agent";
import {
	clampThinkingLevel,
	type Api,
	type Model,
} from "@earendil-works/pi-ai";
import { isPersistent, supportsPersistent } from "../persistent/state.ts";
import type { ResponsesBody } from "../providers/openai-codex/types.ts";
import { isObject } from "./activation/config-values.ts";
import { supportsCodexReasoningUpdates } from "./model-identity.ts";

export { supportsCodexReasoningUpdates };

export const CODEX_REASONING_UPDATE_TYPE = "codex-reasoning-update";
type ThinkingLevel = ReturnType<ExtensionAPI["getThinkingLevel"]>;

export interface CodexReasoningUpdate {
	protocol: 1;
	id: string;
	lane: string;
	initialEffort: string;
	effort: string;
}

const pendingUpdates = new WeakMap<
	ExtensionAPI,
	{
		sessionId: string;
		compactionId: string | undefined;
		updates: CodexReasoningUpdate[];
	}
>();

export function flushCodexReasoningUpdates(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
): void {
	const pending = pendingUpdates.get(pi);
	pendingUpdates.delete(pi);
	if (pending?.sessionId !== ctx.sessionManager.getSessionId()) return;
	if (
		pending.compactionId !==
		ctx.sessionManager
			.getBranch()
			.findLast((entry) => entry.type === "compaction")?.id
	)
		return;
	for (const update of pending.updates)
		pi.appendEntry(CODEX_REASONING_UPDATE_TYPE, update);
}

export function codexReasoningLane(model: Model<Api>): string {
	return JSON.stringify([model.provider, model.api, model.id]);
}

export function readCodexReasoningUpdate(value: unknown): CodexReasoningUpdate {
	if (
		!value ||
		typeof value !== "object" ||
		!("protocol" in value) ||
		value.protocol !== 1 ||
		!("id" in value) ||
		typeof value.id !== "string" ||
		!value.id ||
		!("lane" in value) ||
		typeof value.lane !== "string" ||
		!value.lane ||
		!("initialEffort" in value) ||
		!validEffort(value.initialEffort) ||
		!("effort" in value) ||
		!validEffort(value.effort)
	) {
		throw new Error("Malformed persisted Codex reasoning update");
	}
	return value as CodexReasoningUpdate;
}

function validEffort(value: unknown): value is string {
	return (
		typeof value === "string" &&
		["low", "medium", "high", "xhigh", "max", "disabled"].includes(value)
	);
}

function effortForLevel(model: Model<Api>, level: ThinkingLevel): string {
	const clamped = clampThinkingLevel(model, level);
	const effort =
		model.thinkingLevelMap?.[clamped] ??
		(clamped === "minimal" ? "low" : clamped);
	if (!validEffort(effort) || effort === "disabled")
		throw new Error(`Unsupported GPT-6 reasoning effort: ${effort}`);
	return effort;
}

export function codexReasoningUpdates(
	messages: readonly AgentMessage[],
	model: Model<Api>,
): CodexReasoningUpdate[] {
	if (!supportsCodexReasoningUpdates(model)) return [];
	const lane = codexReasoningLane(model);
	return messages.flatMap((message) => {
		if (
			message.role !== "custom" ||
			message.customType !== CODEX_REASONING_UPDATE_TYPE
		)
			return [];
		const update = readCodexReasoningUpdate(message.details);
		return update.lane === lane ? [update] : [];
	});
}

// Before the first override there is no update entry. Kept messages from a
// previous window do not establish the new window's starting effort.
function lastAssistantEffort(
	branch: readonly SessionEntry[],
	model: Model<Api>,
): string | undefined {
	if (!supportsPersistent(model)) return undefined;
	for (let index = branch.length - 1; index >= 0; index--) {
		const entry = branch[index]!;
		if (entry.type === "compaction") break;
		if (entry.type !== "message") continue;
		const message = entry.message;
		if (
			message.role === "assistant" &&
			message.provider === model.provider &&
			message.api === model.api &&
			message.model === model.id &&
			validEffort(message.providerThinkingLevel)
		)
			return message.providerThinkingLevel;
	}
	return undefined;
}

/** Record changes to effective effort, not a replacement of earlier model-visible history. */
export function recordCodexReasoningUpdate(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	messages: readonly AgentMessage[],
	previousLevel?: ThinkingLevel,
): void {
	const model = ctx.model;
	if (!model || !supportsCodexReasoningUpdates(model)) return;
	const lane = codexReasoningLane(model);
	const sessionId = ctx.sessionManager.getSessionId();
	const branch = ctx.sessionManager.getBranch();
	const compactionId = branch.findLast(
		(entry) => entry.type === "compaction",
	)?.id;
	const pending = pendingUpdates.get(pi);
	const queued =
		pending?.sessionId === sessionId && pending.compactionId === compactionId
			? pending.updates
			: [];
	const updates = [
		...codexReasoningUpdates(messages, model),
		...queued.filter((update) => update.lane === lane),
	];
	const persistent = isPersistent(ctx);
	const effort = persistent
		? "disabled"
		: effortForLevel(model, pi.getThinkingLevel());
	const previous =
		updates.at(-1)?.effort ??
		lastAssistantEffort(branch, model) ??
		(!persistent && previousLevel
			? effortForLevel(model, previousLevel)
			: undefined);
	if (previous === undefined || previous === effort) return;
	// Streaming changes become bookkeeping only after the current tool batch finishes.
	const update: CodexReasoningUpdate = {
		protocol: 1,
		id: randomUUID(),
		lane,
		initialEffort: updates[0]?.initialEffort ?? previous,
		effort,
	};
	if (ctx.isIdle()) {
		flushCodexReasoningUpdates(pi, ctx);
		pi.appendEntry(CODEX_REASONING_UPDATE_TYPE, update);
	} else
		pendingUpdates.set(pi, {
			sessionId,
			compactionId,
			updates: [...queued, update],
		});
}

export function hasPendingCodexReasoningUpdate(
	messages: readonly AgentMessage[],
): boolean {
	for (let index = messages.length - 1; index >= 0; index--) {
		const message = messages[index]!;
		if (message.role === "assistant") return false;
		if (
			message.role === "custom" &&
			message.customType === CODEX_REASONING_UPDATE_TYPE
		)
			return true;
	}
	return false;
}

function isUpdate(item: unknown): item is Record<string, unknown> {
	return isObject(item) && item["type"] === "configuration_update";
}

/** The selector and the pinned top-level effort can both differ from the sent effort. */
export function effectiveCodexEffort(body: ResponsesBody): string | undefined {
	const reasoning = body.input.findLast(isUpdate)?.["reasoning"];
	return isObject(reasoning) && typeof reasoning["effort"] === "string"
		? reasoning["effort"]
		: body.reasoning?.effort;
}

/** Run after replay too: native checkpoints can restore an update at the tail. */
export function normalizeCodexConfigurationUpdates<
	T extends {
		input: unknown[];
		model?: string | undefined;
		[key: string]: unknown;
	},
>(body: T, supportsEffortUpdates = true): T {
	if (!body.input.some(isUpdate)) return body;
	// A model switch is a new lane; native configuration is not portable to models without mid-convo effort updates.
	if (!supportsEffortUpdates)
		return { ...body, input: body.input.filter((item) => !isUpdate(item)) };
	if (
		body["truncation"] === "auto" ||
		(Array.isArray(body["context_management"]) &&
			body["context_management"].length > 0)
	) {
		throw new Error(
			"GPT-6 reasoning updates cannot use automatic truncation or server automatic compaction; use an explicit compaction_trigger",
		);
	}
	// Multiple selector presses before a response are one effective update.
	// Persisted records stay intact; never append adjacent native updates.
	const input: unknown[] = [];
	for (const item of body.input) {
		if (isUpdate(item) && isUpdate(input.at(-1))) input.pop();
		input.push(item);
	}
	return { ...body, input };
}
