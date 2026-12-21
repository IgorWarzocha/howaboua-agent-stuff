import { isDeepStrictEqual } from "node:util";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { TextContent } from "@earendil-works/pi-ai";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";

// Pi converts custom messages to user messages but passes array blocks through.
// Use fresh objects, never content or timestamps, as proof of their origin.
type CustomSource = "custom" | "branch-custom";
const customBlocks = new WeakMap<
	object,
	{ source: CustomSource; text: string }
>();
const wireBlocks = new WeakMap<
	object,
	{ source: CustomSource | "instructions"; text: string }
>();

// Mixed persisted/transient custom types are ambiguous after context hooks.
export function persistedCustomTypes(
	branch: readonly SessionEntry[],
): ReadonlySet<string> {
	const persisted = new Set<string>();
	for (const entry of branch) {
		if (entry.type === "custom_message" || entry.type === "custom")
			persisted.add(entry.customType);
		else if (entry.type === "message" && entry.message.role === "custom")
			persisted.add(entry.message.customType);
	}
	return persisted;
}

export function prepareCustomMessage(
	message: Extract<AgentMessage, { role: "custom" }>,
	source: CustomSource,
): AgentMessage {
	const content = message.content;
	const text =
		typeof content === "string"
			? content
			: content.length === 1 && content[0]?.type === "text"
				? content[0].text
				: undefined;
	if (text === undefined) return message;
	const block: TextContent = {
		...(typeof content === "string" ? {} : content[0]),
		type: "text",
		text,
	};
	customBlocks.set(block, { source, text });
	return { ...message, content: [block] };
}

export function recordCustomProjection(block: object, projected: object) {
	const proof = customBlocks.get(block);
	if (proof) wireBlocks.set(projected, proof);
}

export function standingInstructionBlock(text: string) {
	const block = { type: "input_text" as const, text };
	wireBlocks.set(block, { source: "instructions", text });
	return block;
}

function singleBlock(item: unknown): object | undefined {
	if (!item || typeof item !== "object" || !("content" in item)) return;
	const content = item.content;
	if (!Array.isArray(content) || content.length !== 1) return;
	const block: unknown = content[0];
	return block && typeof block === "object" ? block : undefined;
}

// Lite copies the outer message and array. Only our own replay clones may
// transfer proof to a new block; a foreign deep rewrite loses it.
export function retainReplayProvenance<T>(item: unknown, clone: T): T {
	const block = singleBlock(item);
	const proof = block && wireBlocks.get(block);
	const copy = proof && singleBlock(clone);
	if (copy) wireBlocks.set(copy, proof);
	return clone;
}

export function requestItemSource(item: unknown) {
	const block = singleBlock(item);
	const proof = block && wireBlocks.get(block);
	if (!proof) return;
	const content = [{ type: "input_text", text: proof.text }];
	const expected =
		proof.source !== "instructions"
			? { role: "user", content }
			: { type: "message", role: "developer", content };
	return isDeepStrictEqual(item, expected) ? proof.source : undefined;
}
