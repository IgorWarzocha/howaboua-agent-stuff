import { requestItemSource } from "../../shared/transport/request-provenance.ts";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { ResponsesCompatibleRequestPayload } from "../compaction/compaction-runtime.ts";
import {
	serializeMessagesToResponsesInput,
	type ResponsesInputItem,
	type SerializeResponsesMessagesOptions,
} from "../compaction/serializer.js";
import {
	areEquivalentValues,
	cloneResponsesInputSlice,
	isRecord,
} from "./payload-structured.ts";
import type { FreshAuthoritativePreamble } from "./payload-preamble.ts";
import type { NativeCompactionEntry } from "../compaction/types.js";
import {
	toPiReplayAgentMessage,
	toReplayAgentMessage,
} from "./replay-message-conversion.ts";

export type SerializedReplaySlice = {
	entries: SessionEntry[];
	messages: AgentMessage[];
	input: ResponsesInputItem[];
};

export type ReplayMessageSet = {
	messages: AgentMessage[];
	input: ResponsesInputItem[];
};

export type ReplayMatch = {
	originalPiReplayInput: ResponsesInputItem[];
	preCompactionKept: ReplayMessageSet;
	postCompactionTail: ReplayMessageSet;
	actualPostCompactionTail: ResponsesInputItem[];
	extraPostCompactionTail: ResponsesInputItem[];
};

const GENERATED_PI_MESSAGE_ID = /^msg_pi_\d+(?:_\d+)?$/;

function replayPrefixValuesEquivalent(left: unknown, right: unknown): boolean {
	if (
		!Array.isArray(left) ||
		!Array.isArray(right) ||
		left.length !== right.length
	)
		return false;
	// Segment serialization restarts its message index. Ignore only the resulting
	// generated assistant ID while requiring the rest of the item to match.
	return left.every((leftItem, index) => {
		if (requestItemSource(leftItem) === "custom") return false;
		const rightItem = right[index];
		if (
			isRecord(leftItem) &&
			isRecord(rightItem) &&
			leftItem["type"] === "message" &&
			rightItem["type"] === "message" &&
			leftItem["role"] === "assistant" &&
			rightItem["role"] === "assistant" &&
			typeof leftItem["id"] === "string" &&
			typeof rightItem["id"] === "string" &&
			GENERATED_PI_MESSAGE_ID.test(leftItem["id"]) &&
			GENERATED_PI_MESSAGE_ID.test(rightItem["id"])
		) {
			return areEquivalentValues(
				{ ...leftItem, id: "msg_pi_generated" },
				{ ...rightItem, id: "msg_pi_generated" },
			);
		}
		return areEquivalentValues(leftItem, rightItem);
	});
}

export function collectReplayMessages(
	entries: readonly SessionEntry[],
): AgentMessage[] {
	const messages: AgentMessage[] = [];

	for (const entry of entries) {
		const message = toReplayAgentMessage(entry);
		if (message) {
			messages.push(message);
		}
	}

	return messages;
}

export function createCompactionSummaryAgentMessage(
	entry: NativeCompactionEntry,
): AgentMessage {
	return {
		role: "compactionSummary",
		summary: entry.summary,
		tokensBefore: entry.tokensBefore,
		timestamp: new Date(entry.timestamp).getTime(),
	} as AgentMessage;
}

export function createReplaySlice(
	entries: readonly SessionEntry[],
	messages: readonly AgentMessage[],
	input: readonly ResponsesInputItem[],
): SerializedReplaySlice {
	return {
		entries: [...entries],
		messages: [...messages],
		input: [...input],
	};
}

function createReplayMessageSet<TApi extends Api>(
	model: Model<TApi>,
	messages: AgentMessage[],
	options?: SerializeResponsesMessagesOptions,
): ReplayMessageSet {
	return {
		messages,
		input: serializeMessagesToResponsesInput(model, messages, options),
	};
}

export function createReplayVariants<TApi extends Api>(args: {
	model: Model<TApi>;
	entries: readonly SessionEntry[];
	serializationOptions?: SerializeResponsesMessagesOptions | undefined;
}): ReplayMessageSet[] {
	const contextMessages: AgentMessage[] = [];
	const piMessages: AgentMessage[] = [];
	let differs = false;
	for (const entry of args.entries) {
		const contextMessage = toReplayAgentMessage(entry);
		const piMessage = toPiReplayAgentMessage(entry);
		if (contextMessage) contextMessages.push(contextMessage);
		if (piMessage) piMessages.push(piMessage);
		if (contextMessage !== piMessage) differs = true;
	}
	const contextSet = createReplayMessageSet(
		args.model,
		contextMessages,
		args.serializationOptions,
	);
	if (!differs || areEquivalentValues(contextMessages, piMessages))
		return [contextSet];
	return [
		contextSet,
		createReplayMessageSet(args.model, piMessages, args.serializationOptions),
	];
}

function clonePayloadConversationInput(args: {
	payloadInput: readonly unknown[];
	freshPreamble: FreshAuthoritativePreamble;
}): ResponsesInputItem[] | undefined {
	const tailEndIndex =
		args.payloadInput.length - args.freshPreamble.trailingInput.length;
	if (tailEndIndex < args.freshPreamble.leadingInput.length) return undefined;
	return cloneResponsesInputSlice(
		args.payloadInput.slice(
			args.freshPreamble.leadingInput.length,
			tailEndIndex,
		),
	);
}

export function findReplaySummary(
	input: readonly unknown[],
	summary: readonly ResponsesInputItem[],
): number {
	const summaryLength = summary.length;
	if (!summaryLength || input.length < summaryLength) return -1;
	const limit = input.length - summaryLength;
	for (let index = 0; index <= limit; index++) {
		if (requestItemSource(input[index]) === "custom") continue;
		let matched = true;
		for (let offset = 0; offset < summaryLength; offset++) {
			if (!areEquivalentValues(input[index + offset], summary[offset])) {
				matched = false;
				break;
			}
		}
		if (matched) return index;
	}
	return -1;
}

export function buildLenientNativeReplayPayload(args: {
	payload: ResponsesCompatibleRequestPayload;
	freshPreamble: FreshAuthoritativePreamble;
	compactedWindow: readonly unknown[];
	compactionSummaryInput: readonly ResponsesInputItem[];
	preCompactionVariants: readonly ReplayMessageSet[];
}):
	| {
			input: unknown[];
			conversationInput: ResponsesInputItem[];
			preCompactionKept: ReplayMessageSet;
	  }
	| undefined {
	const conversationInput = clonePayloadConversationInput({
		payloadInput: args.payload.input,
		freshPreamble: args.freshPreamble,
	});
	if (!conversationInput) return undefined;
	const summaryIndex = findReplaySummary(
		conversationInput,
		args.compactionSummaryInput,
	);
	if (summaryIndex < 0) return undefined;
	const preceding = conversationInput.slice(0, summaryIndex);
	const keptStart = summaryIndex + args.compactionSummaryInput.length;
	// A context hook can edit the live tail independently. Only suppress a
	// complete, unchanged kept window immediately after the surviving summary.
	let kept: ReplayMessageSet = { messages: [], input: [] };
	let following = conversationInput.slice(keptStart);
	for (const variant of args.preCompactionVariants) {
		if (!variant.input.length) continue;
		const persisted: ResponsesInputItem[] = [];
		const transient: ResponsesInputItem[] = [];
		for (const item of following) {
			if (requestItemSource(item) === "custom") transient.push(item);
			else persisted.push(item);
			if (persisted.length === variant.input.length) break;
		}
		if (!replayPrefixValuesEquivalent(persisted, variant.input)) continue;
		kept = { messages: variant.messages, input: persisted };
		following = [
			...transient,
			...following.slice(persisted.length + transient.length),
		];
		break;
	}
	return {
		preCompactionKept: kept,
		conversationInput: [...preceding, ...following],
		input: [
			...args.freshPreamble.leadingInput,
			...preceding,
			...args.compactedWindow,
			...following,
			...args.freshPreamble.trailingInput,
		],
	};
}

export function findReplayMatch<TApi extends Api>(args: {
	model: Model<TApi>;
	payloadInput: readonly unknown[];
	freshPreamble: FreshAuthoritativePreamble;
	compactionSummaryMessage: AgentMessage;
	compactionSummaryInput?: readonly ResponsesInputItem[] | undefined;
	omittedWindow?: ReplayMessageSet | undefined;
	preCompactionVariants: readonly ReplayMessageSet[];
	postCompactionEntries: readonly SessionEntry[];
	postCompactionVariants?: readonly ReplayMessageSet[] | undefined;
	serializationOptions?: SerializeResponsesMessagesOptions | undefined;
}): ReplayMatch | undefined {
	const compactionSummaryInput =
		args.compactionSummaryInput ??
		serializeMessagesToResponsesInput(
			args.model,
			[args.compactionSummaryMessage],
			args.serializationOptions,
		);
	const omittedWindow =
		args.omittedWindow ??
		createReplayMessageSet(args.model, [], args.serializationOptions);
	const preCompactionVariants = [...args.preCompactionVariants, omittedWindow];
	const postCompactionVariants =
		args.postCompactionVariants ??
		createReplayVariants({
			model: args.model,
			entries: args.postCompactionEntries,
			serializationOptions: args.serializationOptions,
		});

	const { leadingInput, trailingInput } = args.freshPreamble;
	const tailEnd = args.payloadInput.length - trailingInput.length;
	if (!areEquivalentValues(args.payloadInput.slice(tailEnd), trailingInput))
		return undefined;
	for (const preCompactionKept of preCompactionVariants) {
		const prefix = [
			...leadingInput,
			...compactionSummaryInput,
			...preCompactionKept.input,
		];
		if (
			prefix.length > tailEnd ||
			!replayPrefixValuesEquivalent(
				args.payloadInput.slice(0, prefix.length),
				prefix,
			)
		)
			continue;
		const tail = args.payloadInput.slice(prefix.length, tailEnd);
		for (const postCompactionTail of postCompactionVariants) {
			// Only proven insertions may interrupt the persisted tail. As before,
			// arbitrary new input may follow it. Never reorder the actual replay.
			const persisted: unknown[] = [];
			const extras: unknown[] = [];
			for (const item of tail) {
				if (
					persisted.length === postCompactionTail.input.length ||
					requestItemSource(item) === "custom"
				)
					extras.push(item);
				else persisted.push(item);
			}
			if (replayPrefixValuesEquivalent(persisted, postCompactionTail.input)) {
				// A repeated turn can match both kept history and the live tail.
				// Prefer omission unless both windows are present in order.
				if (preCompactionKept === omittedWindow) {
					const history = tail.filter(
						(item) => requestItemSource(item) !== "custom",
					);
					if (
						args.preCompactionVariants.some(({ input }) => {
							const expected = [...input, ...postCompactionTail.input];
							return (
								input.length > 0 &&
								replayPrefixValuesEquivalent(
									history.slice(0, expected.length),
									expected,
								)
							);
						})
					)
						return undefined;
				}
				const actualPostCompactionTail = cloneResponsesInputSlice(tail);
				const extraPostCompactionTail = cloneResponsesInputSlice(extras);
				if (!actualPostCompactionTail || !extraPostCompactionTail)
					return undefined;
				return {
					originalPiReplayInput: [
						...prefix,
						...postCompactionTail.input,
						...trailingInput,
					],
					preCompactionKept,
					postCompactionTail,
					actualPostCompactionTail,
					extraPostCompactionTail,
				};
			}
		}
	}

	return undefined;
}
