import { isRecord } from "../handoff-link.ts";
import { Pcm24To16 } from "../pcm24-to-16.ts";
import { GEMINI_LIVE_MODEL, type GeminiVoiceSection } from "../settings.ts";
import type { RealtimeAudio } from "../pcm-audio.ts";
import { GeminiConversationContext } from "./conversation-context.ts";
import { GeminiConversationOutput } from "./conversation-output.ts";
import {
	functionDeclarations,
	GeminiFunctions,
	type GeminiToolDefinition,
} from "./functions.ts";
import { GeminiHangup } from "./hangup.ts";
import { GeminiHostUpdates } from "./host-updates.ts";
import { GeminiLiveSession, type RecoveryLoss } from "./live-session.ts";
import { geminiConversationConfig } from "./setup-config.ts";

export interface ConversationEffects {
	status?(status: "listening" | "speaking" | "reconnecting"): void;
	transcript?(
		entry:
			| { role: "user"; text: string }
			| { role: "assistant"; text: string; interrupted: boolean },
	): void;
	fail(error: unknown): void;
	end(): void;
	warn(message: string): void;
	recoveryNotice(message: string): void;
}

interface CallSetup {
	refreshKey?(): Promise<string>;
	instructions: string;
	context: string;
	inputAudioTranscription: object;
	delegate(request: string, id: string): void | Promise<string>;
	tools?: {
		definitions: readonly GeminiToolDefinition[];
		execute(
			name: string,
			args: Record<string, unknown>,
			id: string,
			signal: AbortSignal,
		): Promise<unknown>;
	};
}

export class GeminiCall {
	private session: GeminiLiveSession | undefined;
	private functions: GeminiFunctions | undefined;
	private input = new Pcm24To16();
	protected ready = false;
	private rotating = false;
	private readonly hangup: GeminiHangup;
	private readonly output: GeminiConversationOutput;
	private readonly callContext = new GeminiConversationContext();
	private readonly hostUpdates = new GeminiHostUpdates(
		() =>
			this.ready &&
			!this.rotating &&
			!this.hangup.active &&
			!this.session?.recordingManualTurn,
		(text, speak, meaningful) => this.sendText(text, speak, meaningful),
	);
	private recoveringWithoutHandle = false;
	private readonly config: GeminiVoiceSection;
	private readonly audio: Pick<RealtimeAudio, "play" | "clear" | "drain">;
	protected readonly effects: ConversationEffects;

	constructor(
		config: GeminiVoiceSection,
		audio: Pick<RealtimeAudio, "play" | "clear" | "drain">,
		effects: ConversationEffects,
	) {
		this.config = config;
		this.audio = audio;
		this.effects = effects;
		this.hangup = new GeminiHangup(
			() => audio.drain(),
			() => effects.end(),
			(error) =>
				effects.warn(
					"Could not confirm Gemini farewell playback: " +
						(error instanceof Error ? error.message : String(error)),
				),
		);
		this.output = new GeminiConversationOutput({
			activity: () => this.hostUpdates.started(),
			callerSpeech: () => this.takeCallerFloor(),
			callerTranscript: (text) => {
				effects.transcript?.({ role: "user", text });
				this.callContext.remember("Caller said", text);
				this.recoveringWithoutHandle = false;
			},
			assistantTranscript: (text, interrupted) => {
				effects.transcript?.({
					role: "assistant",
					text,
					interrupted,
				});
				this.callContext.remember(
					interrupted ? "Gemini (interrupted)" : "Gemini",
					text,
				);
			},
			interrupt: () => {
				this.hostUpdates.callerInterrupted();
				this.audio.clear();
			},
			play: (pcm) => {
				this.audio.play(pcm);
				this.hangup.audio();
			},
			settled: () => {
				this.hostUpdates.settled();
				this.hangup.settled();
			},
			status: (status) => this.effects.status?.(status),
		});
	}

	async connect(
		key: string,
		signal: AbortSignal,
		setup: CallSetup,
	): Promise<void> {
		const {
			tools,
			instructions,
			context: summary,
			inputAudioTranscription,
		} = setup;
		signal.throwIfAborted();
		this.functions = new GeminiFunctions({
			scheduleResponses:
				!this.config.thinkingLevel || this.config.thinkingLevel === "MINIMAL",
			execute: async (name, args, id, toolSignal) => {
				if (name === "end_the_call") {
					if (Object.keys(args).length)
						throw new Error("end_the_call takes no arguments");
					toolSignal.throwIfAborted();
					if (this.output.interrupted) return { closing: false };
					return this.hangup.request(id)
						? {
								closing: true,
								instruction:
									"Give one brief farewell in your own words, then stop. Do not call more tools.",
							}
						: { closing: true, instruction: "Do not repeat the farewell." };
				}
				if (name !== "send_task") {
					if (!tools) throw new Error("Unknown Gemini function");
					return tools.execute(name, args, id, toolSignal);
				}
				const request =
					typeof args["request"] === "string" ? args["request"].trim() : "";
				if (!request || Object.keys(args).length !== 1)
					throw new Error("send_task expects one nonempty request");
				toolSignal.throwIfAborted();
				if (
					this.recoveringWithoutHandle &&
					this.callContext.hasSubmitted(request)
				)
					return { submitted: true, alreadySubmitted: true };
				const admission = setup.delegate(request, id);
				// A pending admission may have reached Pi even if this socket drops.
				this.callContext.recordSubmission(request);
				if (admission) await admission;

				// Host owns its normal admission and approvals; this does not attest execution.
				return {
					submitted: true,
					status: "running",
					instruction:
						"The task is running asynchronously. Wait for the result update; do not retry, apologize, or claim failure while waiting.",
				};
			},
			onDispatch: () => this.session?.invalidateCheckpoint(),
			reply: (message) => this.session?.reply(message),
			fail: this.effects.fail,
		});
		const session = new GeminiLiveSession({
			key,
			...(setup.refreshKey ? { refreshKey: setup.refreshKey } : {}),
			manualActivity: this.config.activityDetection === "manual",
			setup: (handle, recovering) => ({
				model: "models/" + GEMINI_LIVE_MODEL,
				...geminiConversationConfig(this.config),
				systemInstruction: this.callContext.setup(
					instructions,
					summary,
					Boolean(recovering && !handle),
				),
				inputAudioTranscription,
				outputAudioTranscription: {},
				contextWindowCompression: { slidingWindow: {} },
				tools: [
					{
						functionDeclarations: functionDeclarations(
							tools?.definitions ?? [],
						),
					},
				],
			}),
			onMessage: (message) => this.receive(message),
			canResume: () =>
				!this.output.generating &&
				!this.hangup.active &&
				!this.hostUpdates.busy &&
				!this.functions?.busy,
			onReconnect: (fresh) => {
				this.rotating = true;
				this.hangup.cancel();
				this.recoveringWithoutHandle = fresh;
				this.functions?.rotate();
				if (this.output.generating) this.audio.clear();
				this.output.reset();
				this.effects.status?.("reconnecting");
			},
			onResumed: (loss) => this.resumed(loss),
			onError: this.effects.fail,
		});
		this.session = session;
		await session.start();
		signal.throwIfAborted();
		this.ready = true;
	}

	appendAudio(pcm: Buffer): void {
		if (!this.ready) return;
		if (this.config.activityDetection === "manual" && pcm.length)
			this.takeCallerFloor();
		this.session?.audio(this.input.convert(pcm));
	}

	pauseAudio(): void {
		if (!this.ready) return;
		if (this.session?.recordingManualTurn) this.hostUpdates.started();
		this.input = new Pcm24To16();
		this.session?.pauseAudio();
	}

	context(text: string, speak = true): void {
		if (!this.ready || !text.trim()) return;
		this.hostUpdates.append(text, speak, true);
	}

	background(text: string): void {
		if (!this.ready || !text.trim()) return;
		// Gemini 4 accepts background conversation content without opening
		// a response, including during output or a caller turn.
		if (this.rotating || this.hangup.active) this.context(text, false);
		else this.sendText(text, false, true);
	}

	outcome(text: string): void {
		if (!this.ready || !text.trim()) return;
		this.hostUpdates.outcome(text);
	}

	greet(handoff = false): void {
		const text = handoff
			? "The caller has joined this session by voice. Welcome them briefly without recapping prior work."
			: "The call has connected. Greet the caller briefly without recapping prior context.";
		this.hostUpdates.append(text, true, false);
	}

	private sendText(text: string, speak: boolean, meaningful: boolean): void {
		try {
			this.session?.send(
				{
					clientContent: {
						turns: [{ role: "user", parts: [{ text }] }],
						turnComplete: speak,
					},
				},
				meaningful,
			);
			if (meaningful) this.callContext.remember("Agent update", text);
		} catch (error) {
			this.effects.fail(error);
		}
	}

	private resumed(loss: RecoveryLoss): void {
		this.effects.status?.("listening");
		if (loss.audio || loss.update) {
			const notice = [
				"Gemini reconnected.",
				loss.audio ? "If you just spoke, please repeat the last part." : "",
				loss.update
					? "A recent Pi update may not have played. Check Pi for the latest."
					: "",
			]
				.filter(Boolean)
				.join(" ");
			this.effects.recoveryNotice(notice);
			this.hostUpdates.append(
				"Host connection notice, not caller input. Convey the facts briefly in your own words without using tools:\n" +
					notice,
				true,
				false,
			);
		}
		this.rotating = false;
		this.hostUpdates.settled();
	}

	async close(): Promise<void> {
		this.ready = false;
		this.hangup.cancel();
		this.functions?.close();
		await this.session?.close();
	}

	private receive(message: Record<string, unknown>): void {
		const content = message["serverContent"];
		if (isRecord(content)) this.output.receive(content);
		this.functions?.receive(message);
		const cancellation = message["toolCallCancellation"];
		if (isRecord(cancellation) && Array.isArray(cancellation["ids"]))
			for (const id of cancellation["ids"])
				if (typeof id === "string") this.hangup.cancel(id);
	}

	private takeCallerFloor(): void {
		if (!this.hangup.cancel()) return;
		this.hostUpdates.callerInterrupted();
	}
}
