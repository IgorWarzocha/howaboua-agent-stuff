import { WebSocket } from "ws";
import type {
	LanPlaybackDiagnostics,
	LanVoiceBrowserConnections,
} from "./browser-connections.ts";
import { errorMessage } from "./browser-wire.ts";
import type { LanVoiceDraftSelection } from "./draft.ts";
import { MicrophoneLevelMonitor } from "../voice-core/microphone-level.ts";
import { LanPlaybackDrain } from "../voice-core/browser/playback-drain.ts";

export type LanVoiceBrowserMode = "conversation" | "dictation";

type LanVoiceBrowserState =
	| { type: "idle" }
	| {
			type: "starting";
			nativeAudio: boolean;
			clientId: string;
			socket: WebSocket;
			mode: LanVoiceBrowserMode;
	  }
	| {
			type: "active";
			nativeAudio: boolean;
			clientId: string;
			socket: WebSocket;
			mode: LanVoiceBrowserMode;
			playbackDrain: boolean;
	  }
	| { type: "closed" };

export interface LanVoiceBrowserClientsOptions {
	onAudioDiagnostics?(diagnostics: LanPlaybackDiagnostics): void;
	ensureConversation(takeoverToken?: string): Promise<void>;
	startDictation(clientId: string, nativeAudio: boolean): Promise<void>;
	finishDictation(
		clientId: string,
		draft?: string,
		revision?: number,
		selection?: LanVoiceDraftSelection,
		canSendClip?: () => boolean,
	): Promise<"sent" | "attached" | undefined>;
	cancelDictation(clientId: string): Promise<void>;
	onConversationActivity(active: boolean): void | Promise<void>;
	onConversationMute(muted: boolean): void;
	conversationMuted(): boolean;
	onConversationInputTooQuiet(inputTooQuiet: boolean): void;
	onConversationAudio(pcm: Buffer): void;
	onDictationAudio(clientId: string, pcm: Buffer): void;
	onPlaybackError?(clientId: string, message?: string): void;
}

export class LanVoiceBrowserSession {
	private readonly options: LanVoiceBrowserClientsOptions;
	private readonly connections: LanVoiceBrowserConnections;
	private state: LanVoiceBrowserState = { type: "idle" };
	private operation = Promise.resolve();
	private finishingClip:
		| { clientId: string; socket: WebSocket; send: boolean }
		| undefined;
	private conversationOwnerId: string | undefined;
	private stopCompletion:
		| { clientId: string; promise: Promise<boolean> }
		| undefined;
	private conversationSpeakerSuppressed = false;
	private readonly playbackDrain = new LanPlaybackDrain();
	private readonly microphoneLevel: MicrophoneLevelMonitor;

	constructor(
		options: LanVoiceBrowserClientsOptions,
		connections: LanVoiceBrowserConnections,
	) {
		this.options = options;
		this.connections = connections;
		this.microphoneLevel = new MicrophoneLevelMonitor(
			options.onConversationInputTooQuiet,
		);
	}

	get closed(): boolean {
		return this.state.type === "closed";
	}

	get busy(): boolean {
		return this.state.type === "starting" || this.state.type === "active";
	}

	get conversationSocket(): WebSocket | undefined {
		return this.state.type === "active" && this.state.mode === "conversation"
			? this.state.socket
			: undefined;
	}

	sendConversationAudio(pcm: Buffer): void {
		const active = this.state;
		if (active.type === "active" && active.mode === "conversation")
			this.connections.sendAudio(active.socket, pcm);
	}

	sendConversationClear(): void {
		const active = this.state;
		if (active.type === "active" && active.mode === "conversation") {
			this.playbackDrain.clear();
			this.connections.sendAudioControl(active.socket, { type: "clear" });
		}
	}

	sendDictationPartial(clientId: string, text: string): void {
		const active = this.state;
		if (
			active.type === "active" &&
			active.mode === "dictation" &&
			active.clientId === clientId
		) {
			this.connections.sendAudioControl(active.socket, {
				type: "dictation.partial",
				text,
			});
		}
	}

	drainConversationPlayback(
		signal?: AbortSignal,
		seal?: () => Promise<void>,
	): Promise<void> {
		const active = this.state;
		if (
			active.type !== "active" ||
			active.mode !== "conversation" ||
			!active.playbackDrain
		)
			return Promise.reject(
				new Error(
					"This voice device cannot confirm playback; update or reconnect it, or use Stop",
				),
			);
		return this.playbackDrain.wait(
			active.socket,
			signal ?? new AbortController().signal,
			seal ?? (async () => {}),
		);
	}

	acknowledgePlayback(socket: WebSocket, id: string): void {
		if (this.conversationSocket === socket)
			this.playbackDrain.acknowledge(socket, id);
	}

	setConversationSpeakerSuppressed(suppressed: boolean): void {
		if (this.conversationSpeakerSuppressed === suppressed) return;
		this.conversationSpeakerSuppressed = suppressed;
		const active = this.state;
		if (active.type === "active" && active.mode === "conversation") {
			if (suppressed) this.playbackDrain.clear();
			this.connections.sendAudioControl(active.socket, {
				type: "speaker_suppressed",
				suppressed,
			});
		}
	}

	release(
		clientId: string,
		socket?: WebSocket,
		terminateConversation = false,
	): Promise<boolean> {
		const clip = this.finishingClip;
		if (clip?.clientId === clientId && (!socket || clip.socket === socket))
			clip.send = false;
		if (terminateConversation && this.stopCompletion?.clientId === clientId)
			return this.stopCompletion.promise;
		const starting = this.state;
		const ownsConversation =
			this.conversationOwnerId === clientId &&
			(!socket ||
				((starting.type === "active" || starting.type === "starting") &&
					starting.socket === socket));
		this.releaseStarting(clientId, socket);
		if (
			this.conversationSocket &&
			(!socket || socket === this.conversationSocket)
		)
			this.playbackDrain.cancel();
		let completion: Promise<boolean>;
		if (
			terminateConversation &&
			starting.type === "starting" &&
			starting.mode === "conversation" &&
			starting.clientId === clientId &&
			(!socket || starting.socket === socket)
		) {
			this.conversationOwnerId = undefined;
			// Stop must cancel startup before waiting for the serialized claim.
			completion = Promise.resolve()
				.then(() => this.options.onConversationActivity(false))
				.then(() => true);
			this.operation = Promise.all([this.operation, completion]).then(
				() => undefined,
				() => undefined,
			);
		} else {
			completion = this.enqueue(async () => {
				const active = this.state;
				const ownsActive =
					active.type === "active" &&
					active.clientId === clientId &&
					(!socket || active.socket === socket);
				if (ownsActive) this.state = { type: "idle" };
				if (ownsActive && active.mode === "conversation")
					this.microphoneLevel.reset();
				if (
					terminateConversation &&
					this.conversationOwnerId === clientId &&
					(!socket || ownsActive)
				) {
					this.conversationOwnerId = undefined;
					await this.options.onConversationActivity(false);
					return true;
				}
				if (ownsActive && active.mode === "dictation")
					await this.options.finishDictation(clientId);
				return false;
			});
		}
		// WS release and HTTP Stop share the actual completion, including failure.
		if (terminateConversation && ownsConversation)
			this.stopCompletion = { clientId, promise: completion };
		return completion;
	}

	releaseStarting(clientId: string, socket?: WebSocket): void {
		const starting = this.state;
		if (
			starting.type !== "starting" ||
			starting.clientId !== clientId ||
			(socket && starting.socket !== socket)
		)
			return;
		this.state = { type: "idle" };
		if (starting.mode === "dictation")
			void this.options.cancelDictation(clientId).catch((error: unknown) =>
				this.connections.sendControl(clientId, {
					type: "error",
					message: errorMessage(error),
				}),
			);
	}

	claim(
		clientId: string,
		socket: WebSocket,
		mode: LanVoiceBrowserMode,
		takeoverToken?: string,
		playbackDrain = false,
		nativeAudio = false,
	): Promise<void> {
		if (this.finishingClip) this.finishingClip.send = false;
		const starting = this.state.type === "starting" ? this.state : undefined;
		if (
			starting &&
			(starting.clientId !== clientId ||
				starting.socket !== socket ||
				starting.mode !== mode ||
				starting.nativeAudio !== nativeAudio)
		) {
			this.releaseStarting(starting.clientId, starting.socket);
			this.connections.sendControl(starting.clientId, {
				type: "stop",
				reason: "replaced",
			});
			starting.socket.close(4001, "replaced");
		}
		return this.enqueue(async () => {
			if (
				this.closed ||
				socket.readyState !== WebSocket.OPEN ||
				!this.connections.isCurrentAudio(clientId, socket)
			)
				return;
			const previous = this.state.type === "active" ? this.state : undefined;
			if (
				previous?.clientId === clientId &&
				previous.socket === socket &&
				previous.mode === mode &&
				previous.nativeAudio === nativeAudio
			)
				return;
			this.playbackDrain.cancel();
			this.state = { type: "idle" };
			if (previous?.mode === "conversation") this.microphoneLevel.reset();
			if (previous && previous.socket !== socket) {
				this.connections.sendControl(previous.clientId, {
					type: "stop",
					reason: "replaced",
				});
				previous.socket.close(4001, "replaced");
			}
			if (previous?.mode === "conversation" && mode !== "conversation") {
				this.conversationOwnerId = undefined;
				await this.options.onConversationActivity(false);
			}
			if (previous?.mode === "dictation")
				await this.options.finishDictation(previous.clientId);
			if (this.closed) return;
			const starting = {
				type: "starting",
				clientId,
				socket,
				mode,
				nativeAudio,
			} as const;
			this.state = starting;
			if (mode === "conversation") {
				this.stopCompletion = undefined;
				this.conversationOwnerId = clientId;
			}
			try {
				if (mode === "conversation")
					await this.options.ensureConversation(takeoverToken);
				else await this.options.startDictation(clientId, nativeAudio);
			} catch (error) {
				if (this.state === starting) this.state = { type: "idle" };
				if (mode === "conversation" && this.conversationOwnerId === clientId)
					this.conversationOwnerId = undefined;
				throw error;
			}
			if (
				this.closed ||
				this.state !== starting ||
				!this.connections.isCurrentAudio(clientId, socket) ||
				socket.readyState !== WebSocket.OPEN
			) {
				if (mode === "dictation") await this.options.cancelDictation(clientId);
				return;
			}
			this.state = {
				type: "active",
				clientId,
				socket,
				mode,
				playbackDrain,
				nativeAudio,
			};
			if (mode === "conversation")
				await this.options.onConversationActivity(true);
			socket.send(
				JSON.stringify({
					type: "active",
					mode,
					...(nativeAudio ? { nativeAudio } : {}),
					...(mode === "conversation"
						? {
								muted: this.options.conversationMuted(),
								speakerSuppressed: this.conversationSpeakerSuppressed,
							}
						: {}),
				}),
			);
		});
	}

	finish(
		clientId: string,
		socket: WebSocket,
		draft: string,
		revision: number,
		selection: LanVoiceDraftSelection,
		sendOnFinish: boolean,
	): Promise<void> {
		const current = this.state;
		const clip =
			current.type === "active" &&
			current.nativeAudio &&
			current.clientId === clientId &&
			current.socket === socket
				? { clientId, socket, send: sendOnFinish }
				: undefined;
		if (clip) {
			if (this.finishingClip) return Promise.resolve();
			this.finishingClip = clip;
		}
		return this.enqueue(async () => {
			const active = this.state;
			if (
				active.type !== "active" ||
				active.clientId !== clientId ||
				active.socket !== socket ||
				active.mode !== "dictation"
			)
				return;
			this.state = { type: "idle" };
			// Cancellation and takeover queue behind finish, but revoke consent immediately.
			const outcome = await this.options.finishDictation(
				clientId,
				draft,
				revision,
				// A failed send must not replace selected draft text.
				active.nativeAudio && sendOnFinish ? undefined : selection,
				() =>
					clip?.send === true &&
					!this.closed &&
					socket.readyState === WebSocket.OPEN &&
					this.connections.isCurrentAudio(clientId, socket),
			);
			if (active.nativeAudio && !outcome) return;
			if (!this.closed && socket.readyState === WebSocket.OPEN)
				socket.send(
					JSON.stringify({
						type: "dictation.complete",
						...(active.nativeAudio
							? { nativeAudio: true, sent: outcome === "sent" }
							: {}),
					}),
				);
		}).finally(() => {
			if (clip && this.finishingClip === clip) this.finishingClip = undefined;
		});
	}

	cancelDictation(clientId: string, socket?: WebSocket): Promise<void> {
		const clip = this.finishingClip;
		if (clip?.clientId === clientId && (!socket || clip.socket === socket)) {
			clip.send = false;
			// Interrupt the pending save before its queued completion can attach the clip.
			return this.options.cancelDictation(clientId).then(() => {
				if (!this.closed && socket?.readyState === WebSocket.OPEN)
					socket.send(JSON.stringify({ type: "dictation.cancelled" }));
			});
		}
		this.releaseStarting(clientId, socket);
		return this.enqueue(async () => {
			const active = this.state;
			if (
				active.type === "active" &&
				active.mode === "dictation" &&
				active.clientId === clientId &&
				(!socket || active.socket === socket)
			) {
				this.state = { type: "idle" };
			}
			await this.options.cancelDictation(clientId);
			if (!this.closed && socket && socket.readyState === WebSocket.OPEN) {
				socket.send(JSON.stringify({ type: "dictation.cancelled" }));
			}
		});
	}

	reportPlaybackError(clientId: string, message?: string): void {
		this.options.onPlaybackError?.(clientId, message);
	}

	resetConversationInputLevel(): void {
		this.microphoneLevel.reset();
	}

	mute(clientId: string, socket: WebSocket, muted: boolean): void {
		const active = this.state;
		if (
			active.type === "active" &&
			active.clientId === clientId &&
			active.socket === socket &&
			active.mode === "conversation"
		) {
			this.options.onConversationMute(muted);
		}
	}

	receiveAudio(clientId: string, socket: WebSocket, pcm: Buffer): void {
		const active = this.state;
		if (
			active.type !== "active" ||
			active.clientId !== clientId ||
			active.socket !== socket
		)
			return;
		if (active.mode === "conversation") {
			this.microphoneLevel.append(pcm);
			this.options.onConversationAudio(pcm);
		} else this.options.onDictationAudio(clientId, pcm);
	}

	async close(): Promise<void> {
		this.playbackDrain.cancel();
		const active = this.state;
		if (active.type === "closed") {
			await this.operation;
			return;
		}
		this.state = { type: "closed" };
		const failures: unknown[] = [];
		if (
			(active.type === "starting" || active.type === "active") &&
			active.mode === "conversation"
		) {
			try {
				this.conversationOwnerId = undefined;
				await this.options.onConversationActivity(false);
			} catch (error) {
				failures.push(error);
			}
		}
		if (
			(active.type === "starting" || active.type === "active") &&
			active.mode === "dictation"
		) {
			try {
				await this.options.cancelDictation(active.clientId);
			} catch (error) {
				failures.push(error);
			}
		}
		this.connections.close(failures);
		try {
			await this.operation;
		} catch (error) {
			failures.push(error);
		}
		if (failures.length === 1) throw failures[0];
		if (failures.length > 1)
			throw new AggregateError(failures, "LAN browser cleanup failed");
	}

	private enqueue<T>(action: () => Promise<T>): Promise<T> {
		const result = this.operation.then(action, action);
		this.operation = result.then(
			() => undefined,
			() => undefined,
		);
		return result;
	}
}
