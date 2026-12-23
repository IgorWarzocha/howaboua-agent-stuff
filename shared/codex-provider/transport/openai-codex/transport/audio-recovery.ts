import {
	hasMultipleAudioClips,
	retryRequestAudioInput,
} from "../audio-input.ts";
import type { AudioRejection } from "../errors.ts";
import type { ResponsesBody, StreamEventShape } from "../types.ts";
import { responseInputsEqual } from "../websocket-continuation.ts";

const MAX_AUDIO_RETRIES = 3;

function hasText(parts: unknown): boolean {
	return (
		Array.isArray(parts) && parts.some((part) => part?.text || part?.refusal)
	);
}

function samplingOutput(
	event: StreamEventShape,
): "status" | "provisional" | "accepted" {
	if (
		event.type === "response.completed" ||
		event.type === "response.output_item.done"
	)
		return "accepted";
	if (
		event.type === "response.created" ||
		event.type === "response.reasoning_summary_part.added"
	)
		return "provisional";
	if (event.type === "response.output_item.added") {
		const item = event.item;
		switch (item?.type) {
			case "function_call":
				return item["arguments"] ? "accepted" : "provisional";
			case "custom_tool_call":
				return item["input"] ? "accepted" : "provisional";
			case "message":
				return hasText(item["content"]) ? "accepted" : "provisional";
			case "reasoning":
				return hasText(item["summary"]) || hasText(item["content"])
					? "accepted"
					: "provisional";
			default:
				return "accepted";
		}
	}
	if (
		event.type === "response.reasoning_summary_part.done" ||
		event.type === "response.content_part.added"
	) {
		return hasText([event["part"]]) ? "accepted" : "provisional";
	}
	if (event["delta"] || event["text"] || event["arguments"] || event["input"])
		return "accepted";
	return "status";
}

// A single logical sampling or compaction request, across all transport attempts.
export class AudioRecovery {
	private retries = 0;
	private outputStarted = false;
	private projection: { original: unknown[]; input: unknown[] } | undefined;
	rejected = false;

	static forRequest(body: ResponsesBody): AudioRecovery | undefined {
		// Caller-supplied deltas cannot be expanded safely. Internally cached WS
		// requests still have the complete body here.
		return !body.previous_response_id && hasMultipleAudioClips(body.input)
			? new AudioRecovery()
			: undefined;
	}

	get retried(): boolean {
		return this.retries > 0;
	}

	get retriedInput(): readonly unknown[] | undefined {
		return this.projection?.input;
	}

	// Compaction can reopen the stream after a transport failure. Resume
	// the smaller prompt, but never transplant its edits onto different input.
	resume(body: ResponsesBody): ResponsesBody {
		if (!this.projection) return body;
		if (
			body.previous_response_id ||
			!responseInputsEqual(this.projection.original, body.input)
		) {
			this.projection = undefined;
			return body;
		}
		return { ...body, input: this.projection.input };
	}

	retry(
		rejection: AudioRejection | undefined,
		body: ResponsesBody,
	): ResponsesBody | undefined {
		if (!rejection || this.rejected) return;
		const input =
			rejection === "combined_limit" &&
			!body.previous_response_id &&
			!this.outputStarted &&
			this.retries < MAX_AUDIO_RETRIES
				? retryRequestAudioInput(body.input)
				: undefined;
		if (!input) {
			this.rejected = true;
			return;
		}
		this.projection = {
			original:
				this.projection?.input === body.input
					? this.projection.original
					: body.input,
			input,
		};
		this.retries++;
		return { ...body, input };
	}

	// Empty item starts are provisional. Don't open a tool or reasoning pane
	// in Pi if the server subsequently rejects this attempt before sampling.
	async *waitForOutput(
		events: AsyncIterable<StreamEventShape>,
	): AsyncIterable<StreamEventShape> {
		const pending: StreamEventShape[] = [];
		for await (const event of events) {
			if (!this.outputStarted) {
				const output = samplingOutput(event);
				if (output === "provisional") {
					pending.push(event);
					continue;
				}
				if (output === "accepted") {
					this.outputStarted = true;
					yield* pending;
					pending.length = 0;
				}
			}
			yield event;
		}
	}
}
