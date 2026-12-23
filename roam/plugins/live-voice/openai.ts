import type { VoiceContext, VoiceSession } from "./provider.ts";
import { ApiLiveTurns } from "./shared/openai/api-live-turns.ts";
import {
	buildCallRequest,
	parseApiLiveAnswer,
	realtimeRequestModel,
	type RealtimeInitialMessageItem,
	renderVoiceStartupContext,
	sendRealtimeContext,
	setupRealtimeCall,
} from "./shared/openai/call-setup.ts";
import {
	realtimeGreeting,
	renderRealtimeTranscriptTail,
	renderRealtimeUserInput,
} from "./shared/openai/prompts.ts";
import { PublicRealtimeTurns } from "./shared/openai/public-turns.ts";
import { ConversationTurns } from "./shared/openai/turn-events.ts";
import type { TurnCallbacks, TurnPeer } from "./shared/openai/turns.ts";
import { observeOpenAIVoiceUsage } from "./shared/openai/usage.ts";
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
		ctx.tools.definitions.map((tool) => ({ type: "function", ...tool })),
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
	let heard = "";
	function recordHeard() {
		if (heard) ctx.said("user", heard);
		heard = "";
	}
	const callbacks: TurnCallbacks = {
		onStatus() {},
		onUserTranscript(text) {
			recordHeard();
			// A request may follow at once with the same words. Show it only once.
			heard = text.trim();
			queueMicrotask(recordHeard);
		},
		onTranscriptChunk(text) {
			// While Pi works, keep speech for the next request so neither overtakes the other.
			if (ctx.working()) return false;
			ctx.overheard(renderRealtimeUserInput("", text));
			return true;
		},
		onTranscriptTail: (text) =>
			ctx.overheard(renderRealtimeTranscriptTail(text)),
		onDelegationError(error) {
			if (active()) emit({ type: "notice", message: error.message });
		},
		onTurn({ input, transcriptDelta, delegationId }) {
			// Non-delegated turns are captions, never instructions for Pi.
			if (!delegationId) {
				recordHeard();
				ctx.said("assistant", input);
				return;
			}
			if (!active()) return;
			if (heard === input.trim()) heard = "";
			const text = renderRealtimeUserInput(input, transcriptDelta);
			void ctx.delegate(text, delegationId, input).catch(() => {
				if (!active()) return;
				emit({
					type: "notice",
					message: "Could not confirm delivery to Pi. Check the conversation.",
				});
				outcome(
					"Your agent may not have the request. Ask the caller to check the conversation. Do not resubmit.",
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
	if (turns instanceof PublicRealtimeTurns)
		turns.configure((name, args, { signal, callId }) =>
			ctx.tools.execute(name, args, callId, signal),
		);
	// Codex Live and GPT Live report no token counts.
	const meter =
		turns instanceof PublicRealtimeTurns
			? observeOpenAIVoiceUsage(
					({ model, usage }) => ctx.spent(model, usage),
					ctx.auth.providerId,
					realtimeRequestModel(model),
				)
			: undefined;
	const greeting = realtimeGreeting(initial.length > 0, ctx.arrived);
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
		meter?.(event);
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
		announce: (text) => update(text, "speakable"),
		progress(text, reasoning) {
			if (text) update(text, "speakable");
			if (reasoning)
				update(
					"Give a brief spoken progress update from this provider summary. This is not a finished result or a new request:\n" +
						reasoning,
					"speakable",
				);
		},
		outcome,
		close,
	};
}
