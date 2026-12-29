import { isUpdate } from "../shared/configuration-updates.ts";
import { persistentIsOn } from "../shared/persistent/mode.ts";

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

/** Whether the request itself says Persistent is on, whichever plugin runs it. */
export function requestIsPersistent(payload: unknown): boolean {
	if (
		!payload ||
		typeof payload !== "object" ||
		!("input" in payload) ||
		!Array.isArray(payload.input)
	)
		return false;
	return persistentIsOn(
		payload.input.flatMap((item: unknown) => {
			if (!item || typeof item !== "object" || !("role" in item)) return [];
			if (item.role !== "developer" && item.role !== "system") return [];
			const content = "content" in item ? item.content : undefined;
			if (typeof content === "string") return [content];
			if (!Array.isArray(content)) return [];
			return content.flatMap((part: unknown) =>
				part &&
				typeof part === "object" &&
				"text" in part &&
				typeof part.text === "string"
					? [part.text]
					: [],
			);
		}),
	);
}
