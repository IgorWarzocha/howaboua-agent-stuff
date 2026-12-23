import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { supportsNativeAudio } from "../../../native-audio/submission.ts";
import { voiceUsageSink } from "../../../shared/usage.ts";
import type { VoiceAudioDiagnostics } from "../../../voice-core/openai/helper-protocol.ts";
import { type OpenAIProviderConfig } from "../config-adapter.ts";
import type { CodexVoiceAuth } from "../auth.ts";
import {
	realtimeRequestModel,
	type RealtimeInitialMessageItem,
} from "../../../voice-core/openai/call-setup.ts";
import type { RealtimePeer } from "../conversation/peer.ts";
import type { RealtimeConversation } from "../conversation/session.ts";
import type { RealtimeVoiceEventDetails } from "../../../voice-core/openai/wire.ts";
import type { CodexDictationSession } from "../dictation/session.ts";
import type { RealtimeVoiceTurn } from "../../../voice-core/openai/turns.ts";
import { observeOpenAIVoiceUsage } from "../../../voice-core/openai/usage.ts";

interface SessionLifecycle<T> {
	stillAuthorizing(): boolean;
	onCreated(session: T): void;
	isCurrent(session: T): boolean;
	onActive(session: T): void;
	onError(session: T, error: Error): void;
	onStatus(status: string): void;
}

interface RealtimeSessionLifecycle extends SessionLifecycle<RealtimeConversation> {
	onEndCall(session: RealtimeConversation): void;
	onDrop(session: RealtimeConversation, error: Error): void;
	onTurn(session: RealtimeConversation, turn: RealtimeVoiceTurn): void;
	onUserTranscript(transcript: string): void;
	onTranscriptChunk(transcript: string): boolean;
	onTranscriptTail(transcript: string): void;
	onAudioDiagnostics(diagnostics: VoiceAudioDiagnostics): void;
	onEvent(event: RealtimeVoiceEventDetails): void;
}

interface DictationSessionLifecycle extends SessionLifecycle<CodexDictationSession> {
	onTranscript(transcript: string): void;
}

export async function startControllerConversation(options: {
	pi: ExtensionAPI;
	ctx: ExtensionContext;
	auth: CodexVoiceAuth;
	config: OpenAIProviderConfig;
	instructions: string;
	initialItems?: RealtimeInitialMessageItem[] | undefined;
	inputMuted?: boolean | undefined;
	greeting?: "fresh" | "contextual" | "handoff" | undefined;
	peer?: RealtimePeer | undefined;
	signal?: AbortSignal | undefined;
	lifecycle: RealtimeSessionLifecycle;
}): Promise<void> {
	if (options.signal?.aborted) {
		await options.peer?.close();
		return;
	}
	const { RealtimeConversation } = await import("../conversation/session.ts");
	if (!options.lifecycle.stillAuthorizing() || options.signal?.aborted) {
		await options.peer?.close();
		return;
	}
	const realtimePeer =
		options.peer ??
		new (await import("../conversation/native-peer.ts")).NativeRealtimePeer();
	if (!options.lifecycle.stillAuthorizing() || options.signal?.aborted) {
		await realtimePeer.close();
		return;
	}
	const record = voiceUsageSink(options.pi, options.ctx);
	let session!: RealtimeConversation;
	session = new RealtimeConversation(
		{
			onError: (error) => options.lifecycle.onError(session, error),
			onDrop: (error) => options.lifecycle.onDrop(session, error),
			onStatus: options.lifecycle.onStatus,
			onEndCall: () => options.lifecycle.onEndCall(session),
			onTurn: (turn) => options.lifecycle.onTurn(session, turn),
			onUserTranscript: options.lifecycle.onUserTranscript,
			onTranscriptChunk: options.lifecycle.onTranscriptChunk,
			onTranscriptTail: options.lifecycle.onTranscriptTail,
			onAudioDiagnostics: options.lifecycle.onAudioDiagnostics,
			onDelegationError: (error) =>
				options.ctx.ui.notify(error.message, "error"),
			onEvent: options.lifecycle.onEvent,
			// Codex Live has no public token meter. API Live uses audio seconds
			// with client delegation, so its Pi work is metered by Pi itself.
			...(options.auth.realtime
				? {
						onUsageEvent: observeOpenAIVoiceUsage(
							record,
							options.config.voice.apiProvider,
							realtimeRequestModel(options.config.voice.model),
						),
					}
				: {}),
		},
		realtimePeer,
		options.config.voice.model === "api-live-1.1"
			? "api-live"
			: options.config.voice.model === "codex-live-1.1"
				? "codex"
				: "realtime",
	);
	options.lifecycle.onCreated(session);
	if (options.signal?.aborted) {
		await session.close();
		return;
	}
	const closeOnAbort = () => {
		void session.close();
	};
	options.signal?.addEventListener("abort", closeOnAbort, { once: true });
	try {
		const liveDelegation =
			options.config.liveDelegation &&
			(options.config.voice.model === "codex-live-1.1" ||
				options.config.voice.model === "api-live-1.1") &&
			supportsNativeAudio(options.pi, options.ctx);
		await session.start(
			options.auth,
			{ ...options.config, liveDelegation },
			options.instructions,
			options.initialItems,
			options.inputMuted,
		);
	} finally {
		options.signal?.removeEventListener("abort", closeOnAbort);
	}
	if (options.lifecycle.isCurrent(session)) {
		session.markEstablished();
		options.lifecycle.onActive(session);
		if (options.greeting) {
			setTimeout(() => {
				if (options.lifecycle.isCurrent(session))
					session.greet(
						options.greeting === "contextual",
						options.greeting === "handoff",
					);
			}, 0).unref?.();
		}
	} else await session.close();
}

export async function startControllerDictation(options: {
	pi: ExtensionAPI;
	ctx: ExtensionContext;
	auth: CodexVoiceAuth;
	config: OpenAIProviderConfig;
	lifecycle: DictationSessionLifecycle;
}): Promise<void> {
	const { CodexDictationSession } = await import("../dictation/session.ts");
	if (!options.lifecycle.stillAuthorizing()) return;
	let session!: CodexDictationSession;
	session = new CodexDictationSession({
		onError: (error) => options.lifecycle.onError(session, error),
		onStatus: options.lifecycle.onStatus,
		onTranscript: options.lifecycle.onTranscript,
		onUsageEvent: observeOpenAIVoiceUsage(
			voiceUsageSink(options.pi, options.ctx),
			"openai-codex",
		),
	});
	options.lifecycle.onCreated(session);
	await session.start(options.auth, options.config);
	if (options.lifecycle.isCurrent(session)) options.lifecycle.onActive(session);
	else await session.close();
}
