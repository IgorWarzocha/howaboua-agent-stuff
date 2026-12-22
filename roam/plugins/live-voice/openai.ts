import type { VoiceContext, VoiceSession } from "./provider.ts";
import { ApiLiveTurns } from "./shared/openai/api-live-turns.ts";
import {
	buildCallRequest,
	parseApiLiveAnswer,
	type RealtimeInitialMessageItem,
	renderVoiceStartupContext,
	sendRealtimeContext,
	setupRealtimeCall,
} from "./shared/openai/call-setup.ts";
import {
	realtimeGreeting,
	renderRealtimeUserInput,
} from "./shared/openai/prompts.ts";
import { PublicRealtimeTurns } from "./shared/openai/public-turns.ts";
import { ConversationTurns } from "./shared/openai/turn-events.ts";
import type { TurnCallbacks, TurnPeer } from "./shared/openai/turns.ts";
import { realtimeCallSignal } from "./shared/openai/wire.ts";

// Only SDP and data-channel messages cross Chord. The browser owns tracks,
// microphone mute, playback and the API Live final-usage handshake.
export async function start(ctx: VoiceContext): Promise<VoiceSession> {
	const { signal, offer, context } = ctx;
	signal.throwIfAborted();
	if (!offer?.startsWith("v=0"))
		throw new Error("OpenAI calls need a WebRTC offer.");
	const initial: RealtimeInitialMessageItem[] = context
		? [
				{
					type: "message",
					role: "developer",
					content: [
						{ type: "input_text", text: renderVoiceStartupContext(context) },
					],
				},
			]
		: [];
	const request = buildCallRequest(
		ctx.auth,
		offer,
		{ voice: ctx.settings.openai },
		ctx.instructions,
		initial,
	);
	const { status, answer } = await setupRealtimeCall(
		request.endpoint,
		request.headers,
		AbortSignal.any([signal, AbortSignal.timeout(30000)]),
		request.requestBody,
	);
	signal.throwIfAborted();
	if (status !== 201)
		throw new Error(
			"OpenAI voice call failed (HTTP " +
				status +
				"). " +
				(request.publicRealtime || request.apiLive
					? "Check your API key, model access and billing."
					: "Check your ChatGPT sign-in and Codex voice access."),
		);
	const sdp = request.apiLive ? parseApiLiveAnswer(answer) : answer;
	if (!sdp.startsWith("v=0") || sdp.length > 65536)
		throw new Error("OpenAI returned an invalid WebRTC answer.");
	ctx.emit({ type: "answer", sdp });
	return conversation(ctx, initial);
}

function conversation(
	ctx: VoiceContext,
	initial: RealtimeInitialMessageItem[],
): VoiceSession {
	const { signal, end, emit } = ctx;
	let closed = false;
	let farewell: ReturnType<typeof setTimeout> | undefined;
	let apiStartup: ReturnType<typeof setTimeout> | undefined;
	const pendingUpdates: {
		text: string;
		channel: "commentary" | "speakable";
	}[] = [];
	const active = () => !closed && !signal.aborted;
	const peer: TurnPeer = {
		sendData(message) {
			if (active()) emit({ type: "data", data: JSON.stringify(message) });
		},
		setSpeakerSuppressed(suppressed) {
			if (active()) emit({ type: "suppress", suppressed });
		},
	};
	const callbacks: TurnCallbacks = {
		onStatus() {},
		onUserTranscript() {},
		onTranscriptTail() {},
		onDelegationError(error) {
			if (active()) emit({ type: "notice", message: error.message });
		},
		onTurn({ input, transcriptDelta, delegationId }) {
			// Non-delegated turns are captions, never instructions for Pi.
			if (!delegationId || !active()) return;
			const text = renderRealtimeUserInput(input, transcriptDelta);
			void ctx.delegate(text, delegationId).catch(() => {
				if (!active()) return;
				emit({
					type: "notice",
					message: "Could not confirm delivery to Pi. Check the conversation.",
				});
				outcome(
					"Delivery to Pi is unconfirmed. Ask the caller to check the conversation. Do not resubmit.",
					delegationId,
				);
			});
		},
		onEndCall() {
			// Public Realtime requests one more response for its farewell.
			farewell ??= setTimeout(
				() => end(new Error("OpenAI did not finish the farewell.")),
				30000,
			);
		},
	};
	const model = ctx.settings.openai.model;
	const turns =
		model === "api-live-1.1"
			? new ApiLiveTurns(callbacks, peer, active, end)
			: model === "codex-live-1.1"
				? new ConversationTurns(callbacks, peer, active, end)
				: new PublicRealtimeTurns(callbacks, peer, active, end, () => {});
	const greeting = realtimeGreeting(initial.length > 0, false);
	if (turns instanceof ApiLiveTurns)
		apiStartup = setTimeout(
			() => end(new Error("GPT Live did not start.")),
			30000,
		);
	else {
		if (turns instanceof PublicRealtimeTurns)
			sendRealtimeContext(peer.sendData, initial);
		turns.sendContext({ type: "session" }, "speakable", greeting);
	}
	function update(text: string, channel: "commentary" | "speakable") {
		if (!active() || farewell) return;
		if (apiStartup) pendingUpdates.push({ text, channel });
		else turns.sendContext({ type: "session" }, channel, text);
	}
	function outcome(text: string, delegationId?: string) {
		if (!active() || farewell) return;
		if (delegationId) turns.handoff.activate(delegationId);
		else turns.handoff.agentStarted();
		turns.handoff.result(text);
		turns.handoff.settle();
	}
	function data(data: string) {
		if (!active()) return;
		const event: unknown = JSON.parse(data);
		if (!event || typeof event !== "object")
			throw new Error("Invalid OpenAI voice event.");
		const kind = realtimeCallSignal(event);
		if (turns instanceof ApiLiveTurns) {
			if (kind === "api-closed") {
				end(new Error("GPT Live ended the call."));
				return;
			}
			if (kind === "api-started" && apiStartup) {
				clearTimeout(apiStartup);
				apiStartup = undefined;
				turns.sendInstructions(greeting);
				for (const { text, channel } of pendingUpdates.splice(0))
					update(text, channel);
			}
		}
		if (kind === "interrupt" && turns instanceof PublicRealtimeTurns) {
			clearTimeout(farewell);
			farewell = undefined;
			turns.cancelEndCall();
		}
		// Capture before receive: the end_call tool arrives on response.done,
		// but playback must include the next response too.
		const finishing = kind === "output-finished" ? farewell : undefined;
		turns.receive(event);
		if (finishing && active())
			void ctx.drain().then(() => {
				if (active() && finishing === farewell) end();
			});
	}
	function close() {
		if (closed) return;
		closed = true;
		signal.removeEventListener("abort", close);
		clearTimeout(apiStartup);
		clearTimeout(farewell);
		turns.handoff.clear();
		turns.drainConversation();
	}
	signal.addEventListener("abort", close, { once: true });
	return {
		audio() {},
		data,
		background: (text) => update(text, "commentary"),
		speakProgress: (text) => update(text, "speakable"),
		outcome,
		close,
	};
}
