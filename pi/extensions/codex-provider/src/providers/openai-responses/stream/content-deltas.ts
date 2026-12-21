import type { ResponseStreamEvent } from "openai/resources/responses/responses.js";
import type { ResponsesStreamOutput } from "./output-items.ts";

const renderReasoningParts = (parts: Map<number, { text: string }>): string =>
	Array.from(parts.entries())
		.sort(([a], [b]) => a - b)
		.map(([, part]) => part.text)
		.join("\n\n");

const renderMessageText = (
	parts: Map<number, { type: "output_text" | "refusal"; text: string }>,
): string =>
	Array.from(parts.entries())
		.sort(([a], [b]) => a - b)
		.map(([, part]) => part.text)
		.join("");

export function applyResponsesContentDelta(
	event: ResponseStreamEvent,
	state: ResponsesStreamOutput,
): boolean {
	const { output, stream, outputStates } = state;
	const emitAppendedDelta = (
		eventType: "thinking_delta" | "text_delta",
		contentIndex: number,
		previous: string,
		next: string,
	) => {
		if (next.startsWith(previous)) {
			const delta = next.slice(previous.length);
			if (delta.length > 0) {
				stream.push({ type: eventType, contentIndex, delta, partial: output });
			}
		}
	};
	if (event.type === "response.reasoning_summary_part.added") {
		const itemState = outputStates.get(event.output_index);
		if (itemState?.kind === "reasoning") {
			const existed = itemState.summaryParts.has(event.summary_index);
			const hadParts = itemState.summaryParts.size > 0;
			itemState.summaryParts.set(event.summary_index, {
				text: event.part.text,
			});
			if (event.summary_index > itemState.maxSummaryIndex) {
				itemState.maxSummaryIndex = event.summary_index;
			}
			if (
				existed ||
				hadParts ||
				event.part.text.length > 0 ||
				itemState.activeSource === "content"
			) {
				itemState.inSync = false;
			}
		}
	} else if (event.type === "response.reasoning_summary_text.delta") {
		const itemState = outputStates.get(event.output_index);
		if (itemState?.kind === "reasoning") {
			const existed = itemState.summaryParts.has(event.summary_index);
			const hadParts = itemState.summaryParts.size > 0;
			const summaryPart = itemState.summaryParts.get(event.summary_index) ?? {
				text: "",
			};
			summaryPart.text += event.delta;
			itemState.summaryParts.set(event.summary_index, summaryPart);
			if (
				itemState.inSync &&
				(itemState.activeSource === null ||
					itemState.activeSource === "summary") &&
				event.summary_index >= itemState.maxSummaryIndex
			) {
				itemState.maxSummaryIndex = event.summary_index;
				itemState.activeSource = "summary";
				const appended =
					!existed && hadParts ? `\n\n${event.delta}` : event.delta;
				if (appended.length > 0) {
					itemState.block.thinking += appended;
					stream.push({
						type: "thinking_delta",
						contentIndex: itemState.blockIndex,
						delta: appended,
						partial: output,
					});
				}
			} else {
				if (event.summary_index > itemState.maxSummaryIndex) {
					itemState.maxSummaryIndex = event.summary_index;
				}
				const previousThinking = itemState.block.thinking;
				const nextThinking = renderReasoningParts(itemState.summaryParts);
				itemState.block.thinking = nextThinking;
				itemState.activeSource = "summary";
				itemState.inSync = true;
				emitAppendedDelta(
					"thinking_delta",
					itemState.blockIndex,
					previousThinking,
					nextThinking,
				);
			}
		}
	} else if (event.type === "response.reasoning_summary_part.done") {
		const itemState = outputStates.get(event.output_index);
		if (itemState?.kind === "reasoning") {
			itemState.summaryParts.set(event.summary_index, {
				text: event.part.text,
			});
			if (event.summary_index > itemState.maxSummaryIndex) {
				itemState.maxSummaryIndex = event.summary_index;
			}
			itemState.block.thinking = renderReasoningParts(itemState.summaryParts);
			itemState.activeSource = "summary";
			itemState.inSync = true;
		}
	} else if (event.type === "response.reasoning_text.delta") {
		const itemState = outputStates.get(event.output_index);
		if (itemState?.kind === "reasoning") {
			const existed = itemState.contentParts.has(event.content_index);
			const hadParts = itemState.contentParts.size > 0;
			const contentPart = itemState.contentParts.get(event.content_index) ?? {
				text: "",
			};
			contentPart.text += event.delta;
			itemState.contentParts.set(event.content_index, contentPart);
			if (
				itemState.inSync &&
				(itemState.activeSource === null ||
					itemState.activeSource === "content") &&
				event.content_index >= itemState.maxContentIndex
			) {
				itemState.maxContentIndex = event.content_index;
				itemState.activeSource = "content";
				const appended =
					!existed && hadParts ? `\n\n${event.delta}` : event.delta;
				if (appended.length > 0) {
					itemState.block.thinking += appended;
					stream.push({
						type: "thinking_delta",
						contentIndex: itemState.blockIndex,
						delta: appended,
						partial: output,
					});
				}
			} else {
				if (event.content_index > itemState.maxContentIndex) {
					itemState.maxContentIndex = event.content_index;
				}
				const previousThinking = itemState.block.thinking;
				const nextThinking = renderReasoningParts(itemState.contentParts);
				itemState.block.thinking = nextThinking;
				itemState.activeSource = "content";
				itemState.inSync = true;
				emitAppendedDelta(
					"thinking_delta",
					itemState.blockIndex,
					previousThinking,
					nextThinking,
				);
			}
		}
	} else if (event.type === "response.content_part.added") {
		const itemState = outputStates.get(event.output_index);
		if (
			itemState?.kind === "message" &&
			(event.part.type === "output_text" || event.part.type === "refusal")
		) {
			const existed = itemState.parts.has(event.content_index);
			const text =
				event.part.type === "output_text"
					? event.part.text
					: event.part.refusal;
			itemState.parts.set(event.content_index, {
				type: event.part.type,
				text,
			});
			if (event.content_index > itemState.maxPartIndex) {
				itemState.maxPartIndex = event.content_index;
			}
			if (existed || text.length > 0) {
				itemState.inSync = false;
			}
		}
	} else if (
		event.type === "response.output_text.delta" ||
		event.type === "response.refusal.delta"
	) {
		const expectedType =
			event.type === "response.output_text.delta" ? "output_text" : "refusal";
		const itemState = outputStates.get(event.output_index);
		if (itemState?.kind === "message") {
			const messagePart = itemState.parts.get(event.content_index) ?? {
				type: expectedType,
				text: "",
			};
			if (messagePart.type === expectedType) {
				messagePart.text += event.delta;
				itemState.parts.set(event.content_index, messagePart);
				if (itemState.inSync && event.content_index >= itemState.maxPartIndex) {
					itemState.maxPartIndex = event.content_index;
					if (event.delta.length > 0) {
						itemState.block.text += event.delta;
						stream.push({
							type: "text_delta",
							contentIndex: itemState.blockIndex,
							delta: event.delta,
							partial: output,
						});
					}
				} else {
					if (event.content_index > itemState.maxPartIndex) {
						itemState.maxPartIndex = event.content_index;
					}
					const previousText = itemState.block.text;
					const nextText = renderMessageText(itemState.parts);
					itemState.block.text = nextText;
					itemState.inSync = true;
					emitAppendedDelta(
						"text_delta",
						itemState.blockIndex,
						previousText,
						nextText,
					);
				}
			}
		}
	} else return false;
	return true;
}
