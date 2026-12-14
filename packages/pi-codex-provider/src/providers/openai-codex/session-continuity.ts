import {
	requestItemSource,
	retainReplayProvenance,
} from "../../adapter/replay/request-provenance.ts";
import type { CanonicalHistoryDecision, ResponsesBody } from "./types.ts";
import { responseInputsEqual } from "./websocket-continuation.ts";
import type { CodexCompactionReplayDecision } from "../../adapter/compaction/diagnostics.ts";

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
		!responseInputsEqual(
			preparedInput.slice(0, reconstructedRequestInput.length),
			reconstructedRequestInput,
		)
	) {
		return "request_prefix_mismatch";
	}
	const reconstructedResponseEnd =
		reconstructedRequestInput.length + state.responseItems.length;
	if (
		!responseInputsEqual(
			preparedInput.slice(
				reconstructedRequestInput.length,
				reconstructedResponseEnd,
			),
			state.responseItems,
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
	const reconstructedResponseEnd =
		state.compactionRequestInput.length + state.responseItems.length;
	return {
		input: [
			...materializedInput(state),
			...structuredClone(preparedInput.slice(reconstructedResponseEnd)),
		],
		decision: "validated",
	};
}

export function recordCanonicalSessionResponse(args: {
	sessionId?: string | undefined;
	url: string;
	accountId: string;
	requestBody: ResponsesBody;
	reconstructedRequestBody?: ResponsesBody | undefined;
	responseItems: readonly unknown[];
	token?: CanonicalSessionToken | undefined;
}): CanonicalSessionState | undefined {
	if (!args.sessionId) return;
	if (args.token && !canonicalSessionTokenMatches(args.sessionId, args.token))
		return;
	const reconstructedRequestInput = (
		args.reconstructedRequestBody ?? args.requestBody
	).input;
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
): { body: ResponsesBody; canonicalHistory?: CanonicalHistoryDecision } {
	const state = sessionId ? canonicalSessions.get(sessionId) : undefined;
	if (!state) return { body: preparedBody };
	if (!matchesLane(state, url, accountId, preparedBody.model)) {
		return { body: preparedBody, canonicalHistory: "identity_mismatch" };
	}

	const canonicalHistory = validateCanonicalInput(state, preparedBody.input);
	// Pi still owns the original recordings. Carry forward the accepted audio
	// edits only for an exact extension of that reconstruction and response.
	// For unedited requests the two snapshot arrays share identity.
	if (
		canonicalHistory !== "validated" ||
		preparedBody.previous_response_id ||
		state.requestBody.input === state.reconstructedRequestInput
	)
		return { body: preparedBody, canonicalHistory };
	return {
		body: {
			...preparedBody,
			input: [
				...state.requestBody.input,
				...preparedBody.input.slice(state.reconstructedRequestInput.length),
			],
		},
		canonicalHistory,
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
