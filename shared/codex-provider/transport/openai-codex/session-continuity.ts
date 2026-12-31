import { isDeepStrictEqual } from "node:util";
import {
	requestItemSource,
	retainReplayProvenance,
} from "../request-provenance.ts";
import type { CanonicalHistoryDecision, ResponsesBody } from "./types.ts";
import {
	responseInputSlicesEqual,
	type ValidatedCanonicalPrefix,
} from "./websocket-continuation.ts";
import type { CodexCompactionReplayDecision } from "./compaction-diagnostics.ts";

export type CanonicalSessionToken = {
	laneIdentity: symbol;
	requestSequence: number;
};

type CanonicalSessionLane = {
	identity: symbol;
	requestSequence: number;
};

type CanonicalSessionState = {
	accountId: string;
	url: string;
	requestBody: ResponsesBody;
	reconstructedRequestInput: readonly unknown[];
	compactionRequestInput: readonly unknown[];
	responseItems: readonly unknown[];
};

const canonicalSessions = new Map<string, CanonicalSessionState>();
const canonicalSessionLanes = new Map<string, CanonicalSessionLane>();

function matchesLane(
	state: CanonicalSessionState,
	url: string,
	accountId: string,
	model: string,
): boolean {
	return (
		state.url === url &&
		state.accountId === accountId &&
		state.requestBody.model === model
	);
}

// Transfer only across our own exact clones. The sent request may have
// different positions from Pi's reconstruction after audio recovery.
function retainInputProvenance(
	source: readonly unknown[],
	copy: readonly unknown[],
) {
	for (const [index, item] of source.entries())
		retainReplayProvenance(item, copy[index]);
}

function materializedInput(state: CanonicalSessionState): unknown[] {
	const input = structuredClone([
		...state.requestBody.input,
		...state.responseItems,
	]);
	retainInputProvenance(state.requestBody.input, input);
	return input;
}

function compactionRequestInput(input: readonly unknown[]): unknown[] {
	const first = input[0];
	const toolsPrefix =
		first &&
		typeof first === "object" &&
		(first as { type?: unknown }).type === "additional_tools"
			? 1
			: 0;
	// Capture before snapshot cloning. Only the compaction comparison omits
	// these items; live continuation and the materialized request retain them.
	return input.filter((item, index) => {
		if (index < toolsPrefix) return false;
		const source = requestItemSource(item);
		return (
			source !== "custom" &&
			!(index === toolsPrefix && source === "instructions")
		);
	});
}

function validateCanonicalInput(
	state: CanonicalSessionState,
	preparedInput: readonly unknown[],
	reconstructedRequestInput = state.reconstructedRequestInput,
): CanonicalHistoryDecision {
	const minimumInputLength =
		reconstructedRequestInput.length + state.responseItems.length;
	if (preparedInput.length < minimumInputLength) {
		return "input_shorter_than_baseline";
	}
	if (
		!responseInputSlicesEqual(
			preparedInput,
			0,
			reconstructedRequestInput,
			0,
			reconstructedRequestInput.length,
		)
	) {
		return "request_prefix_mismatch";
	}
	if (
		!responseInputSlicesEqual(
			state.responseItems,
			0,
			preparedInput,
			reconstructedRequestInput.length,
			state.responseItems.length,
			state.requestBody.client_metadata?.["turn_id"],
		)
	) {
		return "response_prefix_mismatch";
	}
	return "validated";
}

function replayCanonicalInput(
	state: CanonicalSessionState,
	preparedInput: readonly unknown[],
): { input?: unknown[] | undefined; decision: CanonicalHistoryDecision } {
	const decision = validateCanonicalInput(
		state,
		preparedInput,
		state.compactionRequestInput,
	);
	if (decision !== "validated") return { decision };
	const added = preparedInput.slice(
		state.compactionRequestInput.length + state.responseItems.length,
	);
	const addedCopy = structuredClone(added);
	// Notes added since the last reply must not pass for the user's own messages.
	retainInputProvenance(added, addedCopy);
	return {
		input: [...materializedInput(state), ...addedCopy],
		decision: "validated",
	};
}

function compactionRequestInputFromMapped(
	rawInput: readonly unknown[],
	clonedInput: readonly unknown[],
): unknown[] {
	const first = rawInput[0];
	const toolsPrefix =
		first &&
		typeof first === "object" &&
		(first as { type?: unknown }).type === "additional_tools"
			? 1
			: 0;
	const result: unknown[] = [];
	for (let index = toolsPrefix; index < rawInput.length; index++) {
		const source = requestItemSource(rawInput[index]);
		if (
			source !== "custom" &&
			!(index === toolsPrefix && source === "instructions")
		) {
			result.push(clonedInput[index]);
		}
	}
	return result;
}

export function recordCanonicalSessionResponse(args: {
	sessionId?: string | undefined;
	url: string;
	accountId: string;
	requestBody: ResponsesBody;
	reconstructedRequestBody?: ResponsesBody | undefined;
	responseItems: readonly unknown[];
	token?: CanonicalSessionToken | undefined;
	validatedPrefix?: ValidatedCanonicalPrefix | undefined;
}): CanonicalSessionState | undefined {
	if (!args.sessionId) return;
	if (args.token && !canonicalSessionTokenMatches(args.sessionId, args.token))
		return;
	const reconstructedRequestInput = (
		args.reconstructedRequestBody ?? args.requestBody
	).input;
	const previous = canonicalSessions.get(args.sessionId);
	const prefix = args.validatedPrefix;
	if (
		previous &&
		prefix &&
		matchesLane(previous, args.url, args.accountId, args.requestBody.model) &&
		reconstructedRequestInput === args.requestBody.input &&
		previous.requestBody.input === previous.reconstructedRequestInput &&
		prefix.input === args.requestBody.input &&
		prefix.baselineRequestInput === previous.requestBody.input &&
		prefix.baselineResponseItems === previous.responseItems &&
		prefix.prefixLength ===
			previous.requestBody.input.length + previous.responseItems.length &&
		args.requestBody.input.length >= prefix.prefixLength
	) {
		// Reuse already-detached prefix items from the previous canonical snapshot
		// and clone only newly appended tail items, response items, and body metadata.
		const previousRequestLen = previous.requestBody.input.length;
		const clonedInput: unknown[] = [];
		for (let index = 0; index < prefix.prefixLength; index++) {
			const rawItem = args.requestBody.input[index];
			const reused =
				index < previousRequestLen
					? previous.requestBody.input[index]
					: previous.responseItems[index - previousRequestLen];
			// Continuation ignores some response fields. Replay must match the full request.
			if (
				requestItemSource(rawItem) === requestItemSource(reused) &&
				isDeepStrictEqual(rawItem, reused)
			) {
				clonedInput.push(reused);
			} else {
				clonedInput.push(
					retainReplayProvenance(rawItem, structuredClone(rawItem)),
				);
			}
		}
		if (args.requestBody.input.length > prefix.prefixLength) {
			const clonedTail = structuredClone(
				args.requestBody.input.slice(prefix.prefixLength),
			);
			for (let index = 0; index < clonedTail.length; index++) {
				const rawIndex = prefix.prefixLength + index;
				clonedInput.push(
					retainReplayProvenance(
						args.requestBody.input[rawIndex],
						clonedTail[index],
					),
				);
			}
		}
		const { input: _input, ...bodyWithoutInput } = args.requestBody;
		const clonedBody = {
			...structuredClone(bodyWithoutInput),
			input: clonedInput,
		} as ResponsesBody;
		const snapshot: CanonicalSessionState = {
			accountId: args.accountId,
			url: args.url,
			requestBody: clonedBody,
			reconstructedRequestInput: clonedInput,
			compactionRequestInput: compactionRequestInputFromMapped(
				args.requestBody.input,
				clonedInput,
			),
			responseItems: structuredClone(args.responseItems),
		};
		canonicalSessions.set(args.sessionId, snapshot);
		return snapshot;
	}
	const snapshot = {
		accountId: args.accountId,
		url: args.url,
		...structuredClone({
			requestBody: args.requestBody,
			reconstructedRequestInput,
			compactionRequestInput: compactionRequestInput(reconstructedRequestInput),
			responseItems: args.responseItems,
		}),
	};
	retainInputProvenance(args.requestBody.input, snapshot.requestBody.input);
	canonicalSessions.set(args.sessionId, snapshot);
	return snapshot;
}

export function captureCanonicalSessionToken(
	sessionId: string | undefined,
): CanonicalSessionToken | undefined {
	if (!sessionId) return undefined;
	let lane = canonicalSessionLanes.get(sessionId);
	if (!lane) {
		lane = { identity: Symbol(), requestSequence: 0 };
		canonicalSessionLanes.set(sessionId, lane);
	}
	lane.requestSequence++;
	return {
		laneIdentity: lane.identity,
		requestSequence: lane.requestSequence,
	};
}

function canonicalSessionTokenMatches(
	sessionId: string,
	token: CanonicalSessionToken,
): boolean {
	const lane = canonicalSessionLanes.get(sessionId);
	return (
		lane?.identity === token.laneIdentity &&
		token.requestSequence === lane.requestSequence
	);
}

export function resolveCanonicalSessionRequest(
	sessionId: string | undefined,
	url: string,
	accountId: string,
	preparedBody: ResponsesBody,
): {
	body: ResponsesBody;
	canonicalHistory?: CanonicalHistoryDecision;
	validatedPrefix?: ValidatedCanonicalPrefix;
} {
	const state = sessionId ? canonicalSessions.get(sessionId) : undefined;
	if (!state) return { body: preparedBody };
	if (!matchesLane(state, url, accountId, preparedBody.model)) {
		return { body: preparedBody, canonicalHistory: "identity_mismatch" };
	}

	const canonicalHistory = validateCanonicalInput(state, preparedBody.input);
	if (canonicalHistory !== "validated" || preparedBody.previous_response_id) {
		return { body: preparedBody, canonicalHistory };
	}
	// Pi still owns the original recordings. Carry forward the accepted audio
	// edits only for an exact extension of that reconstruction and response.
	// For unedited requests the two snapshot arrays share identity.
	const body =
		state.requestBody.input === state.reconstructedRequestInput
			? preparedBody
			: {
					...preparedBody,
					input: [
						...state.requestBody.input,
						...preparedBody.input.slice(state.reconstructedRequestInput.length),
					],
				};
	return {
		body,
		canonicalHistory,
		validatedPrefix: {
			input: body.input,
			baselineRequestInput: state.requestBody.input,
			baselineResponseItems: state.responseItems,
			prefixLength: state.requestBody.input.length + state.responseItems.length,
		},
	};
}

export function canonicalCompactionPromptInput(
	sessionId: string,
	model: string,
	identity?: { url: string; accountId: string } | undefined,
	reconstructedInput?: readonly unknown[] | undefined,
): unknown[] | undefined {
	return resolveCanonicalCompactionPromptInput(
		sessionId,
		model,
		identity,
		reconstructedInput,
	).input;
}

export function hasCanonicalSession(sessionId: string): boolean {
	return canonicalSessions.has(sessionId);
}

export function resolveCanonicalCompactionPromptInput(
	sessionId: string,
	model: string,
	identity?: { url: string; accountId: string } | undefined,
	reconstructedInput?: readonly unknown[] | undefined,
): { input?: unknown[] | undefined; decision: CodexCompactionReplayDecision } {
	const state = canonicalSessions.get(sessionId);
	if (!state) return { decision: "no_state" };
	if (state.requestBody.model !== model) return { decision: "model_mismatch" };
	if (
		identity &&
		(state.url !== identity.url || state.accountId !== identity.accountId)
	)
		return { decision: "identity_mismatch" };
	if (!reconstructedInput)
		return {
			input: materializedInput(state),
			decision: "validated",
		};
	const replay = replayCanonicalInput(state, reconstructedInput);
	return {
		...(replay.input ? { input: replay.input } : {}),
		decision: replay.decision === "compaction" ? "validated" : replay.decision,
	};
}

export function canonicalCompactionRequestBody(
	sessionId: string,
	model: string,
	identity: { url: string; accountId: string },
): ResponsesBody | undefined {
	const state = canonicalSessions.get(sessionId);
	if (!state || !matchesLane(state, identity.url, identity.accountId, model))
		return undefined;
	const body = structuredClone({ ...state.requestBody, input: [] });
	delete body.previous_response_id;
	return body;
}

export function clearCanonicalSessions(sessionId?: string): void {
	if (sessionId) {
		canonicalSessions.delete(sessionId);
		canonicalSessionLanes.delete(sessionId);
		return;
	}
	canonicalSessions.clear();
	canonicalSessionLanes.clear();
}
