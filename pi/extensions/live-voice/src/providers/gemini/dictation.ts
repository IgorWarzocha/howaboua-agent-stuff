import { isRecord } from "../../shared/handoff-link.ts";
import { Pcm24To16 } from "../../shared/pcm24-to-16.ts";
import {
	GEMINI_TRANSCRIBE_MODEL,
	type GeminiVoiceSection,
} from "../../types.ts";
import { GeminiLiveConnection } from "./live-connection.ts";
import { geminiInputTranscription } from "./transcription.ts";

const FINAL_TRANSCRIPT_TIMEOUT_MS = 10_000;

export class GeminiDictation {
	private readonly connection: GeminiLiveConnection;
	private readonly input = new Pcm24To16();
	private readonly final = Promise.withResolvers<string>();
	private phase: "ready" | "recording" | "finishing" | "closed" = "ready";
	private finalTimer: ReturnType<typeof setTimeout> | undefined;
	private readonly smart: boolean;
	private transcript = "";
	private failure: Error | undefined;

	constructor(options: {
		key: string;
		config: GeminiVoiceSection;
		onPartial(text: string): void;
		onError(error: Error): void;
	}) {
		void this.final.promise.catch(() => {});
		this.smart = options.config.smartDictation;
		this.connection = new GeminiLiveConnection({
			key: options.key,
			setup: {
				model: "models/" + GEMINI_TRANSCRIBE_MODEL,
				generationConfig: { responseModalities: ["TEXT"] },
				inputAudioTranscription: geminiInputTranscription(
					options.config,
					"dictation",
				),
				realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
			},
			onContent: (message) => this.receive(message, options.onPartial),
			onError: (error) => {
				this.failure = error;
				this.final.reject(error);
				options.onError(error);
			},
		});
	}

	get ready(): Promise<void> {
		return this.connection.ready;
	}

	get finalizedText(): string {
		return this.transcript;
	}

	appendAudio(pcm: Buffer): void {
		if (this.phase !== "recording" && this.phase !== "ready") return;
		if (!pcm.length) return;
		const input = this.input.convert(pcm);
		if (this.phase === "ready") {
			this.connection.send({ realtimeInput: { activityStart: {} } });
			this.phase = "recording";
		}
		this.connection.audio(input);
	}

	async finish(): Promise<string> {
		if (this.failure) throw this.failure;
		if (this.phase === "closed" || this.phase === "ready") return "";
		if (this.phase === "recording") {
			this.phase = "finishing";
			this.connection.audio(this.input.flush());
			this.connection.send({ realtimeInput: { activityEnd: {} } });
			this.finalTimer = setTimeout(() => {
				this.final.reject(
					new Error(
						"Gemini did not return a final transcript. Try dictating again.",
					),
				);
			}, FINAL_TRANSCRIPT_TIMEOUT_MS);
		}
		return this.final.promise;
	}

	close(): Promise<void> {
		this.phase = "closed";
		clearTimeout(this.finalTimer);
		this.final.reject(new Error("Gemini dictation cancelled"));
		return this.connection.close();
	}

	private receive(
		message: Record<string, unknown>,
		onPartial: (text: string) => void,
	): void {
		const content = message["serverContent"];
		if (!isRecord(content)) return;
		const final = content["inputTranscription"];
		if (isRecord(final)) {
			const text =
				typeof final["text"] === "string" ? final["text"].trim() : "";
			// SMART final results replace the entire recording, including deletions.
			if (this.smart) this.transcript = text;
			else if (text)
				this.transcript = [this.transcript, text].filter(Boolean).join(" ");
			onPartial(this.finalizedText);
			// Manual VAD closes one utterance. Wait for an authoritative transcript.
			if (this.phase === "finishing") {
				clearTimeout(this.finalTimer);
				this.final.resolve(this.finalizedText);
			}
			return;
		}
		const interim = content["interimInputTranscription"];
		if (isRecord(interim) && typeof interim["text"] === "string") {
			const preview = interim["text"].trim();
			onPartial(
				this.smart
					? preview
					: [this.finalizedText, preview].filter(Boolean).join(" "),
			);
		}
	}
}
