import { MAX_REALTIME_VOICE_INPUT_BYTES } from "../../voice-core/openai/wire.ts";
import { withoutAudioMarkers } from "../../voice-core/clips/token.ts";

export function realtimeGreeting(
	contextual: boolean,
	arrival: boolean,
): string {
	return arrival
		? "The user has just arrived from another session by voice. Give a short, distinctive arrival greeting that makes the switch clear and naturally acknowledges this session's topic or state. Do not repeat the continuity summary or start a task. Then wait for them to speak."
		: contextual
			? "The voice session has started with context from the ongoing conversation. Greet the user by naturally acknowledging the relevant topic, state, or next step. Do not give a generic hello or repeat the context summary. Then wait for them to speak."
			: "The voice session has started. Give the user a short, distinctive greeting with some personality; a bare generic hello is not enough. Then wait for them to speak.";
}

export function realtimeContextTransition(
	reason: "threshold" | "overflow" | "rollover" | "refreshed",
): string {
	if (reason === "refreshed")
		return "Speak now. In one short sentence, tell the caller the context refresh is complete and name the work we were doing. Continue the conversation without a greeting, recap or question.";
	return reason === "rollover"
		? "Tell the caller now, in one short sentence, that we’re switching context windows and there may be a brief pause. Do not wait for the caller to reply."
		: reason === "overflow"
			? "The conversation exceeded its context limit. Context is being condensed and the interrupted work will resume automatically. Briefly tell the caller in your own words."
			: "Conversation context is being condensed. Briefly tell the caller in your own words.";
}

// Keep the delegated request distinct from quoted speech, including markup
// spoken by either participant. An empty input records context without a task.
export function renderRealtimeUserInput(
	input: string,
	transcriptDelta?: string,
): string {
	const transcript = transcriptDelta
		? `\n  <transcript_delta>${escapeXml(transcriptDelta)}</transcript_delta>`
		: "";
	return `<realtime_delegation>\n  <input>${escapeXml(input)}</input>${transcript}\n</realtime_delegation>`;
}

export function renderRealtimeTranscriptTail(transcriptDelta: string): string {
	return `Remaining voice transcript. Do not respond unless it contains an unhandled request.\n<transcript_delta>${escapeXml(transcriptDelta)}</transcript_delta>`;
}

export function renderPiSteer(input: unknown): string | undefined {
	if (typeof input !== "string") return undefined;
	const text = input.trim();
	if (!text || Buffer.byteLength(text) > MAX_REALTIME_VOICE_INPUT_BYTES)
		return undefined;
	return `<active_work_input>\n  <input>${escapeXml(text)}</input>\n  <routing>already delivered; update context, do not delegate again, and wait for the result</routing>\n</active_work_input>`;
}

function escapeXml(value: string): string {
	return withoutAudioMarkers(value)
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;");
}
