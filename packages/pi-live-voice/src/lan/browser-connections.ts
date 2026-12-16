import type { ServerResponse } from "node:http";
import { type RawData, WebSocket } from "ws";
import { remoteJsonPreview, remoteJsonString } from "../shared/remote-json.ts";
import {
	type NativePlaybackDiagnostics,
	nativePlaybackDiagnostics,
} from "./native-audio-diagnostics.ts";

// Providers can burst several seconds of 24kHz PCM faster than TCP drains over Wi-Fi/SSH.
// Keep enough socket headroom to avoid mid-phrase frame drops while bounding stalled clients.
const MAX_SOCKET_AUDIO_BACKLOG = 24_000 * 2 * 16;
const MAX_SSE_BACKLOG_BYTES = 256 * 1024;
const MAX_STALLED_SSE_HEARTBEATS = 2;
const AUDIO_REPORT_INTERVAL_MS = 5_000;

export interface LanEventConnectionOptions {
	includePiEvents?: boolean | undefined;
}

interface EventClient {
	response: ServerResponse;
	includePiEvents: boolean;
	draining: boolean;
	stalledHeartbeats: number;
}

export type LanPlaybackDiagnostics =
	| LanSourcePlaybackDiagnostics
	| NativePlaybackDiagnostics;

interface LanSourcePlaybackDiagnostics {
	[key: string]: unknown;
	source: "lan-playback";
	clientId: string;
	hostUnixMs: number;
	reason: "interval" | "closed" | "replaced" | "server-closed";
	windowMs: number;
	sentFrames: number;
	sentBytes: number;
	droppedFrames: number;
	droppedBytes: number;
	maxSocketBacklogBytes: number;
	// Observed sendAudio entry timing, not network jitter; includes normal pauses.
	sourcePcmArrivalGapMaxMs: number;
	sourcePcmArrivalGapIncludesPauses: true;
}

interface AudioReportState {
	startedAt: number;
	lastArrivalAt: number;
	sentFrames: number;
	sentBytes: number;
	droppedFrames: number;
	droppedBytes: number;
	maxSocketBacklogBytes: number;
	sourcePcmArrivalGapMaxMs: number;
	timer?: ReturnType<typeof setTimeout> | undefined;
}

interface AudioConnectionCallbacks {
	onMessage(data: RawData, isBinary: boolean): void;
	onReplaced(previous: WebSocket): void;
	onClose(): void;
}

export class LanVoiceBrowserConnections {
	private readonly eventResponses = new Map<string, EventClient>();
	private readonly audioSockets = new Map<string, WebSocket>();
	private readonly audioReports = new WeakMap<WebSocket, AudioReportState>();
	private readonly clientIds = new WeakMap<WebSocket, string>();

	private readonly onAudioDiagnostics:
		| ((report: LanPlaybackDiagnostics) => void)
		| undefined;

	constructor(onAudioDiagnostics?: (report: LanPlaybackDiagnostics) => void) {
		this.onAudioDiagnostics = onAudioDiagnostics;
	}

	connectEvents(
		clientId: string,
		response: ServerResponse,
		closed: boolean,
		options?: LanEventConnectionOptions,
	): void {
		if (closed) {
			response.end();
			return;
		}
		const previous = this.eventResponses.get(clientId);
		const client: EventClient = {
			response,
			includePiEvents: options?.includePiEvents ?? true,
			draining: false,
			stalledHeartbeats: 0,
		};
		this.eventResponses.set(clientId, client);
		previous?.response.end();
		response.once("close", () => {
			if (this.eventResponses.get(clientId) === client)
				this.eventResponses.delete(clientId);
		});
	}

	connectAudio(
		clientId: string,
		socket: WebSocket,
		closed: boolean,
		callbacks: AudioConnectionCallbacks,
	): void {
		if (closed) {
			socket.close(1012, "server closing");
			return;
		}
		const previous = this.audioSockets.get(clientId);
		this.clientIds.set(socket, clientId);
		this.audioSockets.set(clientId, socket);
		if (previous) {
			this.finishAudioReport(previous, "replaced");
			callbacks.onReplaced(previous);
		}
		previous?.close(4001, "replaced");
		socket.send(
			JSON.stringify({ type: "connected", nativeAudioDiagnostics: 1 }),
		);
		let lastNativeReport = -Infinity;
		socket.on("message", (data, isBinary) => {
			if (!isBinary) {
				const text = data.toString();
				if (text.length <= 8192) {
					let value: unknown;
					try {
						value = JSON.parse(text);
					} catch {
						/* Existing wire handler owns invalid JSON. */
					}
					if (
						value &&
						typeof value === "object" &&
						"type" in value &&
						value.type === "native_audio_diagnostics"
					) {
						if (
							!this.isCurrentAudio(clientId, socket) ||
							performance.now() - lastNativeReport < 500
						)
							return;
						lastNativeReport = performance.now();
						const report = nativePlaybackDiagnostics(
							value as Record<string, unknown>,
							clientId,
						);
						if (report) {
							try {
								this.onAudioDiagnostics?.(report);
							} catch {
								console.warn(
									"[voice audio] Native playback diagnostics could not be saved",
								);
							}
							this.sendAudioControl(socket, {
								type: "native_audio_diagnostics_ack",
								hostUnixMs: report.hostUnixMs,
								probeId: report.client["probe_id"],
							});
						}
						return;
					}
				}
			}
			callbacks.onMessage(data, isBinary);
		});
		socket.once("close", () => {
			this.finishAudioReport(socket, "closed");
			if (this.audioSockets.get(clientId) === socket)
				this.audioSockets.delete(clientId);
			callbacks.onClose();
		});
	}

	isCurrentAudio(clientId: string, socket: WebSocket): boolean {
		return this.audioSockets.get(clientId) === socket;
	}

	sendControl(clientId: string, value: unknown): void {
		const client = this.eventResponses.get(clientId);
		if (!client) return;
		this.writeEvent(
			clientId,
			client,
			`data: ${JSON.stringify(value)}\n\n`,
			false,
		);
	}

	hasEventClients(): boolean {
		return this.eventResponses.size > 0;
	}

	private hasPiEventClients(): boolean {
		for (const client of this.eventResponses.values())
			if (client.includePiEvents) return true;
		return false;
	}

	hasAudioClients(): boolean {
		return [...this.audioSockets.values()].some(
			(socket) => socket.readyState === WebSocket.OPEN,
		);
	}

	broadcastControl(value: unknown): void {
		if (this.eventResponses.size === 0) return;
		const frame = `data: ${JSON.stringify(value)}\n\n`;
		for (const [clientId, client] of this.eventResponses)
			this.writeEvent(clientId, client, frame, false);
	}

	broadcastPiEvent(
		event: string,
		data: unknown,
		source: "local" | "transferred",
	): void {
		if (!this.hasPiEventClients()) return;
		let json: string | undefined;
		try {
			// Handoff data already passed through remoteJsonValue at the sender.
			json = source === "local" ? remoteJsonString(data) : JSON.stringify(data);
		} catch (error) {
			json = JSON.stringify({
				serializationError:
					error instanceof Error ? error.message : String(error),
			});
		}
		const prefix = `data: {"type":"pi.event","event":${JSON.stringify(event)}`;
		const suffix = "}\n\n";
		const field = json === undefined ? "" : ',"data":';
		const overhead = Buffer.byteLength(prefix) + field.length + suffix.length;
		const budget = MAX_SSE_BACKLOG_BYTES - overhead;
		if (budget <= 0) return;
		let frameBytes = overhead + Buffer.byteLength(json ?? "");
		if (json !== undefined && frameBytes > MAX_SSE_BACKLOG_BYTES) {
			json = JSON.stringify(
				remoteJsonPreview(
					json,
					budget,
					source === "transferred" ? data : undefined,
				),
			);
			frameBytes = overhead + Buffer.byteLength(json);
		}
		const frame = prefix + field + (json ?? "") + suffix;
		const droppable =
			event === "message_update" || event === "tool_execution_update";
		for (const [clientId, client] of this.eventResponses)
			if (client.includePiEvents)
				this.writeEvent(clientId, client, frame, droppable, frameBytes);
	}

	private writeEvent(
		clientId: string,
		client: EventClient,
		frame: string,
		droppable: boolean,
		frameBytes = Buffer.byteLength(frame),
	): void {
		const { response } = client;
		if (response.writableEnded || response.destroyed) {
			if (this.eventResponses.get(clientId) === client)
				this.eventResponses.delete(clientId);
			return;
		}
		if (droppable) {
			if (
				client.draining ||
				response.writableLength + frameBytes > MAX_SSE_BACKLOG_BYTES
			)
				return;
		} else if (response.writableLength + frameBytes > MAX_SSE_BACKLOG_BYTES) {
			this.closeEventClient(clientId, client);
			return;
		}
		try {
			if (!response.write(frame)) this.markEventDraining(client);
		} catch {
			this.closeEventClient(clientId, client);
		}
	}

	private markEventDraining(client: EventClient): void {
		if (client.draining) return;
		client.draining = true;
		client.stalledHeartbeats = 0;
		client.response.once("drain", () => {
			client.draining = false;
			client.stalledHeartbeats = 0;
		});
	}

	private closeEventClient(clientId: string, client: EventClient): void {
		if (this.eventResponses.get(clientId) === client)
			this.eventResponses.delete(clientId);
		try {
			if (!client.response.writableEnded) client.response.end();
		} catch {
			/* Ignore cleanup errors on closing sockets. */
		}
	}

	sendAudio(socket: WebSocket, pcm: Buffer): void {
		if (socket.readyState !== WebSocket.OPEN) return;
		const now = performance.now();
		const report = this.audioReports.get(socket) ?? {
			startedAt: now,
			lastArrivalAt: now,
			sentFrames: 0,
			sentBytes: 0,
			droppedFrames: 0,
			droppedBytes: 0,
			maxSocketBacklogBytes: 0,
			sourcePcmArrivalGapMaxMs: 0,
		};
		this.audioReports.set(socket, report);
		report.sourcePcmArrivalGapMaxMs = Math.max(
			report.sourcePcmArrivalGapMaxMs,
			now - report.lastArrivalAt,
		);
		report.lastArrivalAt = now;
		report.maxSocketBacklogBytes = Math.max(
			report.maxSocketBacklogBytes,
			socket.bufferedAmount,
		);
		if (socket.bufferedAmount < MAX_SOCKET_AUDIO_BACKLOG) {
			socket.send(pcm);
			report.maxSocketBacklogBytes = Math.max(
				report.maxSocketBacklogBytes,
				socket.bufferedAmount,
			);
			report.sentFrames++;
			report.sentBytes += pcm.byteLength;
		} else {
			report.droppedFrames++;
			report.droppedBytes += pcm.byteLength;
		}
		if (!report.timer) {
			report.startedAt = now;
			report.timer = setTimeout(
				() => this.flushAudioReport(socket, "interval"),
				AUDIO_REPORT_INTERVAL_MS,
			);
			report.timer.unref();
		}
	}

	private flushAudioReport(
		socket: WebSocket,
		reason: LanSourcePlaybackDiagnostics["reason"],
	): void {
		const report = this.audioReports.get(socket);
		if (!report) return;
		clearTimeout(report.timer);
		report.timer = undefined;
		if (report.sentFrames + report.droppedFrames === 0) return;
		const diagnostics: LanPlaybackDiagnostics = {
			source: "lan-playback",
			clientId: this.clientIds.get(socket) ?? "unknown",
			hostUnixMs: Date.now(),
			reason,
			windowMs: performance.now() - report.startedAt,
			sentFrames: report.sentFrames,
			sentBytes: report.sentBytes,
			droppedFrames: report.droppedFrames,
			droppedBytes: report.droppedBytes,
			maxSocketBacklogBytes: report.maxSocketBacklogBytes,
			sourcePcmArrivalGapMaxMs: report.sourcePcmArrivalGapMaxMs,
			sourcePcmArrivalGapIncludesPauses: true,
		};
		report.sentFrames =
			report.sentBytes =
			report.droppedFrames =
			report.droppedBytes =
				0;
		report.maxSocketBacklogBytes = report.sourcePcmArrivalGapMaxMs = 0;
		// Persistence failures must not change playback or socket cleanup.
		try {
			this.onAudioDiagnostics?.(diagnostics);
		} catch {
			console.warn("[voice audio] LAN playback diagnostics could not be saved");
		}
	}

	private finishAudioReport(
		socket: WebSocket,
		reason: LanSourcePlaybackDiagnostics["reason"],
	): void {
		this.flushAudioReport(socket, reason);
		this.audioReports.delete(socket);
	}

	sendAudioControl(socket: WebSocket, value: unknown): void {
		if (socket.readyState === WebSocket.OPEN)
			socket.send(JSON.stringify(value));
	}

	heartbeat(): void {
		for (const [clientId, client] of this.eventResponses) {
			const { response } = client;
			if (response.writableEnded || response.destroyed) {
				this.eventResponses.delete(clientId);
				continue;
			}
			if (client.draining) {
				client.stalledHeartbeats += 1;
				if (
					client.stalledHeartbeats >= MAX_STALLED_SSE_HEARTBEATS ||
					response.writableLength >= MAX_SSE_BACKLOG_BYTES
				) {
					this.closeEventClient(clientId, client);
				}
				continue;
			}
			try {
				if (!response.write(": keepalive\n\n")) this.markEventDraining(client);
			} catch {
				this.closeEventClient(clientId, client);
			}
		}
	}

	close(failures: unknown[]): void {
		for (const socket of this.audioSockets.values()) {
			this.finishAudioReport(socket, "server-closed");
			try {
				socket.terminate();
			} catch (error) {
				failures.push(error);
			}
		}
		this.audioSockets.clear();
		for (const client of this.eventResponses.values()) {
			try {
				client.response.end();
			} catch (error) {
				failures.push(error);
			}
		}
		this.eventResponses.clear();
	}
}
