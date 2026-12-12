import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { appendDictationToEditor } from "../shared/dictation-draft.ts";
import type { VoiceConfig, VoiceShortcutAction } from "../types.ts";
import type { startCapture } from "./capture.ts";
import { saveNativeAudio } from "./storage.ts";

type Capture = Awaited<ReturnType<typeof startCapture>>;
const status = "voice-native-audio";

export class LocalNativeAudio {
	private recording: Promise<Capture> | undefined;
	private ending: Promise<void> | undefined;
	private ctx: ExtensionContext | undefined;
	private readonly config: (ctx: ExtensionContext) => VoiceConfig;

	constructor(config: (ctx: ExtensionContext) => VoiceConfig) {
		this.config = config;
	}
	get active() {
		return Boolean(this.recording);
	}
	async handleShortcut(action: VoiceShortcutAction, ctx: ExtensionContext) {
		if (action === "dictate-finish") return this.end(false);
		if (action === "dictate-toggle") return this.handleDictate(ctx);
		if (action === "dictate-start" && !this.active) await this.start(ctx);
	}
	async handleDictate(ctx: ExtensionContext) {
		if (this.active) return this.end(false);
		await this.start(ctx);
	}
	cancel() {
		return this.end(true);
	}

	private async start(ctx: ExtensionContext) {
		this.ctx = ctx;
		ctx.ui.setStatus(status, "● Recording audio");
		const recording = import("./capture.ts").then(({ startCapture }) =>
			startCapture((error) => {
				if (this.recording !== recording || this.ending) return;
				ctx.ui.notify(error.message, "error");
				void this.cancel().catch((failure) =>
					ctx.ui.notify(String(failure), "error"),
				);
			}, this.config(ctx)),
		);
		this.recording = recording;
		try {
			await recording;
		} catch (error) {
			this.clear();
			throw error;
		}
	}

	private end(cancel: boolean) {
		const recording = this.recording;
		const ctx = this.ctx;
		if (!recording || !ctx) return Promise.resolve();
		this.ending ??= recording
			.then(async (capture) => {
				if (cancel) return capture.cancel();
				const wav = await capture.stop();
				const { token } = await saveNativeAudio(wav);
				appendDictationToEditor(ctx, token);
			})
			.finally(() => this.clear());
		return this.ending;
	}

	private clear() {
		this.ctx?.ui.setStatus(status, undefined);
		this.ctx = undefined;
		this.recording = undefined;
		this.ending = undefined;
	}
}
