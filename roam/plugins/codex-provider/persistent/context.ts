import {
	INSTRUCTIONS,
	RETIRE,
	RENEW_AFTER_MS,
	utcMinute,
	persistentDeadline,
	isUpdate,
} from "../shared/persistent-mode.ts";
import { type Context } from "@earendil-works/pi-roam/v1";
import {
	type EntryId,
	type Harness,
	type HookApi,
	type Message,
	defineDoc,
	LiveDoc,
} from "@earendil-works/pi-roam/v1/worker";
import { openaiResponsesPlugin } from "../plugin.ts";
import { PersistentReminderEntry } from "./contract.ts";

export const PersistentDoc = defineDoc<{
	enabled: boolean;
	first?: EntryId;
	started?: number;
}>({
	kind: openaiResponsesPlugin.id("persistent"),
	version: 1,
	scope: "session",
	initial: () => ({ enabled: false }),
	checkpointWhen: () => true,
});
export async function persistentMessages(
	durable: Harness,
	api: HookApi,
	ctx: Context,
	messages: readonly Message[],
	supported: boolean,
) {
	const now = api.now();
	const last = messages.findLast(
		(m) =>
			m.role === "system" &&
			typeof m.content === "string" &&
			m.content.startsWith("<persistent_mode>"),
	);
	const wasActive = !!last && last.content !== RETIRE;
	const pieces: string[] = [];
	const addition = await durable.commit(async (tx) => {
		const state = await tx.doc(PersistentDoc);
		if (!state.enabled || !supported) {
			if (!wasActive) return;
			pieces.push(RETIRE);
		} else {
			const first = (await tx.doc(LiveDoc, api.conversationId)).run?.first;
			if (
				state.started === undefined ||
				now - state.started >= RENEW_AFTER_MS ||
				(first && first !== state.first)
			) {
				state.started = now;
				if (first) state.first = first;
			}
			if (!wasActive) pieces.push(INSTRUCTIONS);
			const deadline = persistentDeadline(state.started);
			const clock = "Current UTC time: " + utcMinute(now) + ".";
			const latest = (prefix: string) => {
				const found = messages.findLast(
					(m) =>
						m.role === "system" &&
						typeof m.content === "string" &&
						m.content.includes(prefix),
				);
				return typeof found?.content === "string" ? found.content : "";
			};
			if (
				!wasActive ||
				!latest("Persistent working deadline:").includes(deadline)
			)
				pieces.push(deadline);
			if (!latest("Current UTC time:").includes(clock)) pieces.push(clock);
		}
		if (!pieces.length) return;
		const message = {
			role: "system" as const,
			content: pieces.join("\n\n"),
			timestamp: now,
		};
		await tx.appendEntry(PersistentReminderEntry, api.conversationId, {
			data: { time: now },
			model: [message],
		});
		return message;
	}, ctx);
	if (addition) return { messages: [...messages, addition] };
}

export function persistentEffort(payload: unknown) {
	if (
		!payload ||
		typeof payload !== "object" ||
		!("input" in payload) ||
		!Array.isArray(payload.input)
	)
		return payload;
	const reasoning =
		"reasoning" in payload && typeof payload.reasoning === "object"
			? payload.reasoning
			: {};
	const input: unknown[] = payload.input;
	// Only a conversation without replies has no cache to lose.
	if (!input.some(isReply))
		return { ...payload, reasoning: { ...reasoning, effort: "disabled" } };
	const kept = input.slice(
		0,
		input.findLastIndex((item) => !isUpdate(item)) + 1,
	);
	const last = kept.findLast(isUpdate)?.["reasoning"] ?? reasoning;
	const disabled =
		!!last &&
		typeof last === "object" &&
		"effort" in last &&
		last.effort === "disabled";
	return {
		...payload,
		input: disabled
			? kept
			: [
					...kept,
					{ type: "configuration_update", reasoning: { effort: "disabled" } },
				],
	};
}

const isReply = (item: unknown) =>
	!!item &&
	typeof item === "object" &&
	(("role" in item && item.role === "assistant") ||
		("type" in item &&
			(item.type === "reasoning" ||
				item.type === "function_call" ||
				item.type === "custom_tool_call")));
