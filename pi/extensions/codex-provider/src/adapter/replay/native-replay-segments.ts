import type { Api, Model } from "@earendil-works/pi-ai";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { ResponsesCompatibleRequestPayload } from "../compaction/compaction-runtime.ts";
import type { NativeCompactionEntry } from "../compaction/types.js";
import {
	compareResponsesInputParity,
	serializeMessagesToResponsesInput,
	type ResponsesInputItem,
	type ResponsesInputMessageItem,
	type SerializeResponsesMessagesOptions,
} from "../compaction/serializer.js";
import {
	cloneOpaqueCompactedWindow,
	cloneResponsesInputSlice,
	isPreambleRole,
	isResponsesInputMessageItem,
} from "./payload-structured.ts";
import { extractFreshAuthoritativePreamble } from "./payload-preamble.ts";
import {
	buildLenientNativeReplayPayload,
	collectReplayMessages,
	createCompactionSummaryAgentMessage,
	createReplaySlice,
	createReplayVariants,
	findReplayMatch,
	type ReplayMessageSet,
	type SerializedReplaySlice,
} from "./native-replay-matching.ts";
import { CODEX_REASONING_UPDATE_TYPE } from "../reasoning-updates.ts";

export type NativeReplaySegments = {
	boundaryIndex: number;
	firstKeptEntryIndex: number;
	instructions?: string | undefined;
	freshPreamble: ResponsesInputMessageItem[];
	trailingPreamble: ResponsesInputMessageItem[];
	compactionSummary: ResponsesInputItem[];
	preCompactionKeptWindow: SerializedReplaySlice;
	compactedWindow: unknown[];
	postCompactionTail: SerializedReplaySlice;
	originalPiReplayInput: ResponsesInputItem[];
	replayInput: unknown[];
};

export type NativeReplayPayloadRewrite = {
	ok: true;
	segments: NativeReplaySegments;
	rewrittenPayload: ResponsesCompatibleRequestPayload;
};

export type NativeReplayPayloadRewriteFailureReason =
	| "compaction-boundary-not-found"
	| "first-kept-entry-not-found"
	| "unsupported-instructions"
	| "invalid-compacted-window"
	| "unexpected-compaction-after-boundary"
	| "expected-pi-replay-mismatch";

export type NativeReplayPayloadRewriteFailure = {
	ok: false;
	reason: NativeReplayPayloadRewriteFailureReason;
	parity?:
		| {
				actual: string[];
				expected: string[];
				mismatches: string[];
		  }
		| undefined;
};

export type NativeReplayPayloadRewriteResult =
	| NativeReplayPayloadRewrite
	| NativeReplayPayloadRewriteFailure;

function findEntryIndexByIdBeforeBoundary(
	entries: readonly SessionEntry[],
	entryId: string,
	boundaryIndex: number,
): number | undefined {
	const index = entries.findIndex(
		(entry, candidateIndex) =>
			candidateIndex < boundaryIndex && entry.id === entryId,
	);
	return index >= 0 ? index : undefined;
}

export function findCompactionBoundaryIndex(
	entries: readonly SessionEntry[],
	compactionEntryId: string,
): number | undefined {
	const boundaryIndex = entries.findIndex(
		(entry) => entry.id === compactionEntryId,
	);
	return boundaryIndex >= 0 ? boundaryIndex : undefined;
}

const COMPACTION_ARTIFACT_CACHE_LIMIT = 16;

type CachedCompactionSummaryEntry = {
	compactionEntry: NativeCompactionEntry;
	summary: string;
	tokensBefore: number;
	timestamp: string;
	transcriptBaseline: SerializeResponsesMessagesOptions["transcriptBaseline"];
	input: ResponsesInputItem[];
};

type CachedCompactionArtifacts = {
	compactionEntry: NativeCompactionEntry;
	summary: string;
	tokensBefore: number;
	timestamp: string;
	sourceCompactedWindow: readonly unknown[] | undefined;
	transcriptBaseline: SerializeResponsesMessagesOptions["transcriptBaseline"];
	preCompactionEntries: readonly SessionEntry[];
	compactionSummaryInput: ResponsesInputItem[];
	preCompactionVariants: ReplayMessageSet[];
	preCompactionPreambleItems: ResponsesInputItem[];
	omittedWindow: ReplayMessageSet;
	compactedWindow: unknown[] | undefined;
};

const compactionSummaryCache = new Map<string, CachedCompactionSummaryEntry>();
const compactionArtifactCache = new Map<string, CachedCompactionArtifacts>();

function compactionCacheKey<TApi extends Api>(
	model: Model<TApi>,
	compactionEntry: NativeCompactionEntry,
	options: SerializeResponsesMessagesOptions | undefined,
): string {
	const compat = model.compat as
		| {
				supportsStrictMode?: boolean | undefined;
				supportsOpenAIGrammarTools?: boolean | undefined;
				supportsMidConvoSystemMessages?: boolean | undefined;
				supportsAdditionalTools?: boolean | undefined;
				supportsToolSearch?: boolean | undefined;
				supportsDeveloperRole?: boolean | undefined;
		  }
		| undefined;
	return JSON.stringify([
		compactionEntry.id,
		compactionEntry.firstKeptEntryId,
		compactionEntry.timestamp,
		model.provider,
		model.api,
		model.id,
		model.baseUrl,
		model.reasoning,
		compat?.supportsStrictMode ?? null,
		compat?.supportsOpenAIGrammarTools ?? null,
		compat?.supportsMidConvoSystemMessages ?? null,
		compat?.supportsAdditionalTools ?? null,
		compat?.supportsToolSearch ?? null,
		compat?.supportsDeveloperRole ?? null,
		options?.includeInstructionsInInput ?? null,
		options?.instructions ?? null,
		options?.blockImages ?? null,
		options?.responsesLite ?? null,
		options?.hiddenToolNames ?? null,
	]);
}

function setBoundedCache<T>(
	cache: Map<string, T>,
	key: string,
	value: T,
): void {
	cache.delete(key);
	if (cache.size >= COMPACTION_ARTIFACT_CACHE_LIMIT) {
		const oldest = cache.keys().next();
		if (!oldest.done) cache.delete(oldest.value);
	}
	cache.set(key, value);
}

function extractPreambleItems(
	items: readonly ResponsesInputItem[],
): ResponsesInputItem[] {
	const result: ResponsesInputItem[] = [];
	for (const item of items) {
		if (isResponsesInputMessageItem(item) && isPreambleRole(item.role)) {
			result.push(item);
		}
	}
	return result;
}

function sameEntryReferences(
	left: readonly SessionEntry[],
	right: readonly SessionEntry[],
): boolean {
	if (left.length !== right.length) return false;
	for (let index = 0; index < left.length; index++) {
		if (left[index] !== right[index]) return false;
	}
	return true;
}

export function getCachedCompactionSummaryInput<TApi extends Api>(
	model: Model<TApi>,
	compactionEntry: NativeCompactionEntry,
	serializationOptions?: SerializeResponsesMessagesOptions | undefined,
): ResponsesInputItem[] {
	const key = compactionCacheKey(model, compactionEntry, serializationOptions);
	const cached = compactionSummaryCache.get(key);
	if (
		cached &&
		cached.compactionEntry === compactionEntry &&
		cached.summary === compactionEntry.summary &&
		cached.tokensBefore === compactionEntry.tokensBefore &&
		cached.timestamp === compactionEntry.timestamp &&
		cached.transcriptBaseline === serializationOptions?.transcriptBaseline
	) {
		compactionSummaryCache.delete(key);
		compactionSummaryCache.set(key, cached);
		return cached.input;
	}
	const input = serializeMessagesToResponsesInput(
		model,
		[createCompactionSummaryAgentMessage(compactionEntry)],
		serializationOptions,
	);
	setBoundedCache(compactionSummaryCache, key, {
		compactionEntry,
		summary: compactionEntry.summary,
		tokensBefore: compactionEntry.tokensBefore,
		timestamp: compactionEntry.timestamp,
		transcriptBaseline: serializationOptions?.transcriptBaseline,
		input,
	});
	return input;
}

function getCompactionArtifacts<TApi extends Api>(
	model: Model<TApi>,
	compactionEntry: NativeCompactionEntry,
	preCompactionEntries: readonly SessionEntry[],
	serializationOptions: SerializeResponsesMessagesOptions,
): CachedCompactionArtifacts {
	const key = compactionCacheKey(model, compactionEntry, serializationOptions);
	const cached = compactionArtifactCache.get(key);
	if (
		cached &&
		cached.compactionEntry === compactionEntry &&
		cached.summary === compactionEntry.summary &&
		cached.tokensBefore === compactionEntry.tokensBefore &&
		cached.timestamp === compactionEntry.timestamp &&
		cached.sourceCompactedWindow === compactionEntry.details?.compactedWindow &&
		cached.transcriptBaseline === serializationOptions.transcriptBaseline &&
		sameEntryReferences(cached.preCompactionEntries, preCompactionEntries)
	) {
		compactionArtifactCache.delete(key);
		compactionArtifactCache.set(key, cached);
		return cached;
	}
	const compactionSummaryInput = getCachedCompactionSummaryInput(
		model,
		compactionEntry,
		serializationOptions,
	);
	const preCompactionVariants = createReplayVariants({
		model,
		entries: preCompactionEntries,
		serializationOptions,
	});
	const preCompactionPreambleItems = extractPreambleItems(
		preCompactionVariants[0]?.input ?? [],
	);
	const omittedWindow: ReplayMessageSet = {
		messages: [],
		input: serializeMessagesToResponsesInput(model, [], serializationOptions),
	};
	const compactedWindow = cloneOpaqueCompactedWindow(
		compactionEntry.details?.compactedWindow ?? [],
	);
	const entry: CachedCompactionArtifacts = {
		compactionEntry,
		summary: compactionEntry.summary,
		tokensBefore: compactionEntry.tokensBefore,
		timestamp: compactionEntry.timestamp,
		sourceCompactedWindow: compactionEntry.details?.compactedWindow,
		transcriptBaseline: serializationOptions.transcriptBaseline,
		preCompactionEntries,
		compactionSummaryInput,
		preCompactionVariants,
		preCompactionPreambleItems,
		omittedWindow,
		compactedWindow,
	};
	setBoundedCache(compactionArtifactCache, key, entry);
	return entry;
}

export function serializeLiveTailToResponsesInput<TApi extends Api>(args: {
	model: Model<TApi>;
	entries: readonly SessionEntry[];
	serializationOptions?: SerializeResponsesMessagesOptions | undefined;
}): ResponsesInputItem[] {
	return serializeMessagesToResponsesInput(
		args.model,
		collectReplayMessages(args.entries),
		args.serializationOptions,
	);
}

function buildNativeReplaySegmentsInternal<TApi extends Api>(args: {
	model: Model<TApi>;
	payload: ResponsesCompatibleRequestPayload;
	branchEntries: readonly SessionEntry[];
	compactionEntry: NativeCompactionEntry;
	serializationOptions?: SerializeResponsesMessagesOptions | undefined;
}): NativeReplayPayloadRewriteResult {
	const serializationOptions: SerializeResponsesMessagesOptions = args
		.compactionEntry.systemMessage
		? {
				...args.serializationOptions,
				transcriptBaseline: args.compactionEntry.systemMessage,
			}
		: { ...args.serializationOptions };
	const boundaryIndex = findCompactionBoundaryIndex(
		args.branchEntries,
		args.compactionEntry.id,
	);
	if (boundaryIndex === undefined) {
		return {
			ok: false,
			reason: "compaction-boundary-not-found",
		};
	}

	const firstKeptEntryIndex = findEntryIndexByIdBeforeBoundary(
		args.branchEntries,
		args.compactionEntry.firstKeptEntryId,
		boundaryIndex,
	);
	if (firstKeptEntryIndex === undefined) {
		return {
			ok: false,
			reason: "first-kept-entry-not-found",
		};
	}

	const preCompactionEntries = args.branchEntries
		.slice(firstKeptEntryIndex, boundaryIndex)
		.filter(
			(entry) => entry.type !== "message" || entry.message.role !== "system",
		)
		.filter(
			(entry) =>
				(entry.type !== "custom" && entry.type !== "custom_message") ||
				entry.customType !== CODEX_REASONING_UPDATE_TYPE,
		);
	const postCompactionEntries = args.branchEntries.slice(boundaryIndex + 1);
	const artifacts = getCompactionArtifacts(
		args.model,
		args.compactionEntry,
		preCompactionEntries,
		serializationOptions,
	);
	// Serialize post-compaction entries once per turn and reuse for both
	// preamble detection (combined with memoized pre-compaction preamble items)
	// and replay matching.
	const postCompactionVariants = createReplayVariants({
		model: args.model,
		entries: postCompactionEntries,
		serializationOptions,
	});
	const persistedPreambleItems = [
		...artifacts.preCompactionPreambleItems,
		...extractPreambleItems(postCompactionVariants[0]?.input ?? []),
	];
	// Window markers and persisted developer updates belong to history, not the fresh prompt envelope.
	const freshPreamble = extractFreshAuthoritativePreamble(
		args.payload,
		persistedPreambleItems,
	);
	if (!freshPreamble) {
		return {
			ok: false,
			reason: "unsupported-instructions",
		};
	}

	if (!artifacts.compactedWindow) {
		return {
			ok: false,
			reason: "invalid-compacted-window",
		};
	}
	const compactedWindow = structuredClone(artifacts.compactedWindow);

	const newerCompactionEntry = postCompactionEntries.some(
		(entry) => entry.type === "compaction",
	);
	if (newerCompactionEntry) {
		return { ok: false, reason: "unexpected-compaction-after-boundary" };
	}

	const contextPostCompactionTailMessages =
		postCompactionVariants[0]?.messages ?? [];
	const compactionSummaryMessage = createCompactionSummaryAgentMessage(
		args.compactionEntry,
	);
	const { compactionSummaryInput, preCompactionVariants, omittedWindow } =
		artifacts;
	const replayMatch = findReplayMatch({
		model: args.model,
		payloadInput: args.payload.input,
		freshPreamble,
		compactionSummaryMessage,
		compactionSummaryInput,
		omittedWindow,
		preCompactionVariants,
		postCompactionEntries,
		postCompactionVariants,
		serializationOptions,
	});

	if (!replayMatch) {
		const lenientReplay = buildLenientNativeReplayPayload({
			payload: args.payload,
			freshPreamble,
			compactedWindow,
			compactionSummaryInput,
			preCompactionVariants,
		});
		if (lenientReplay) {
			return {
				ok: true,
				segments: {
					boundaryIndex,
					firstKeptEntryIndex,
					instructions: freshPreamble.instructions,
					freshPreamble: freshPreamble.leadingInput,
					trailingPreamble: freshPreamble.trailingInput,
					compactionSummary: structuredClone(compactionSummaryInput),
					preCompactionKeptWindow: createReplaySlice(
						preCompactionEntries,
						lenientReplay.preCompactionKept.messages,
						lenientReplay.preCompactionKept.input,
					),
					compactedWindow,
					postCompactionTail: createReplaySlice(
						postCompactionEntries,
						[],
						lenientReplay.conversationInput,
					),
					originalPiReplayInput:
						cloneResponsesInputSlice(args.payload.input) ?? [],
					replayInput: lenientReplay.input,
				},
				rewrittenPayload: {
					...args.payload,
					...(freshPreamble.instructions !== undefined
						? { instructions: freshPreamble.instructions }
						: {}),
					input: lenientReplay.input,
				},
			};
		}
		const expectedInput = [
			...freshPreamble.leadingInput,
			...compactionSummaryInput,
			...(preCompactionVariants[0]?.input ?? []),
			...(postCompactionVariants[0]?.input ?? []),
			...freshPreamble.trailingInput,
		];
		const parity = compareResponsesInputParity(
			args.payload.input,
			expectedInput,
		);
		return {
			ok: false,
			reason: "expected-pi-replay-mismatch",
			parity: {
				actual: parity.actual,
				expected: parity.expected,
				mismatches: parity.mismatches,
			},
		};
	}

	const freshPreambleCount = freshPreamble.leadingInput.length;
	const compactionSummaryCount = compactionSummaryInput.length;
	const preCompactionKeptCount = replayMatch.preCompactionKept.input.length;
	const actualCompactionSummary = cloneResponsesInputSlice(
		args.payload.input.slice(
			freshPreambleCount,
			freshPreambleCount + compactionSummaryCount,
		),
	);
	const actualPreCompactionKeptWindow = cloneResponsesInputSlice(
		args.payload.input.slice(
			freshPreambleCount + compactionSummaryCount,
			freshPreambleCount + compactionSummaryCount + preCompactionKeptCount,
		),
	);
	const actualPostCompactionTail = replayMatch.actualPostCompactionTail;
	if (
		!actualCompactionSummary ||
		!actualPreCompactionKeptWindow ||
		!actualPostCompactionTail
	) {
		return {
			ok: false,
			reason: "expected-pi-replay-mismatch",
		};
	}

	const preCompactionKeptWindow = createReplaySlice(
		preCompactionEntries,
		replayMatch.preCompactionKept.messages,
		actualPreCompactionKeptWindow,
	);
	const postCompactionTail = createReplaySlice(
		postCompactionEntries,
		contextPostCompactionTailMessages,
		actualPostCompactionTail,
	);

	return {
		ok: true,
		segments: {
			boundaryIndex,
			firstKeptEntryIndex,
			instructions: freshPreamble.instructions,
			freshPreamble: freshPreamble.leadingInput,
			trailingPreamble: freshPreamble.trailingInput,
			compactionSummary: actualCompactionSummary,
			preCompactionKeptWindow,
			compactedWindow,
			postCompactionTail,
			originalPiReplayInput: replayMatch.originalPiReplayInput,
			replayInput: [
				...freshPreamble.leadingInput,
				...compactedWindow,
				...actualPostCompactionTail,
				...freshPreamble.trailingInput,
			],
		},
		rewrittenPayload: {
			...args.payload,
			...(freshPreamble.instructions !== undefined
				? { instructions: freshPreamble.instructions }
				: {}),
			input: [
				...freshPreamble.leadingInput,
				...compactedWindow,
				...actualPostCompactionTail,
				...freshPreamble.trailingInput,
			],
		},
	};
}

export function rewriteResponsesPayloadWithNativeReplay<
	TApi extends Api,
>(args: {
	model: Model<TApi>;
	payload: ResponsesCompatibleRequestPayload;
	branchEntries: readonly SessionEntry[];
	compactionEntry: NativeCompactionEntry;
	serializationOptions?: SerializeResponsesMessagesOptions | undefined;
}): NativeReplayPayloadRewriteResult {
	return buildNativeReplaySegmentsInternal(args);
}
