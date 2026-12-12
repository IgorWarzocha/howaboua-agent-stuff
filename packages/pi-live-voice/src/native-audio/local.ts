import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { appendDictationToEditor } from "../shared/dictation-draft.ts";
import type { VoiceConfig, VoiceShortcutAction } from "../types.ts";
import type { startCapture } from "./capture.ts";
import { removeNativeAudio, saveNativeAudio } from "./storage.ts";

type Capture = Awaited<ReturnType<typeof startCapture>>;
const status = "voice-native-audio";

export class LocalNativeAudio {
	private recording: Promise<Capture> | undefined;
	private ending: Promise<void> | undefined;
	private ctx: ExtensionContext | undefined;
	private sendModel: ExtensionContext["model"];
	private cancelled = false;
	private readonly config: (ctx: ExtensionContext) => VoiceConfig;
	private readonly send: (token: string, ctx: ExtensionContext) => void;

	constructor(
		config: (ctx: ExtensionContext) => VoiceConfig,
		send: (token: string, ctx: ExtensionContext) => void,
	) {
		this.config = config;
		this.send = send;
	}
	get active() {
		return Boolean(this.recording);
	}
	async handleShortcut(action: VoiceShortcutAction, ctx: ExtensionContext) {
		if (action === "dictate-finish") return this.end();
		if (action === "dictate-toggle") return this.handleDictate(ctx);
		if (action === "dictate-start" && !this.active) await this.start(ctx);
	}
	async handleDictate(ctx: ExtensionContext) {
		if (this.active) return this.end();
		await this.start(ctx);
	}
	cancel() {
		this.cancelled = true;
		return this.end();
	}

	private async start(ctx: ExtensionContext) {
		const config = this.config(ctx);
		this.ctx = ctx;
		this.cancelled = false;
		this.sendModel =
			config.nativeAudio.enabled && config.nativeAudio.sendOnFinish
				? ctx.model
				: undefined;
		ctx.ui.setStatus(
			status,
			this.sendModel ? "● Recording · sends on finish" : "● Recording audio",
		);
		const recording = import("./capture.ts").then(({ startCapture }) =>
			startCapture((error) => {
				if (this.recording !== recording || this.ending) return;
				ctx.ui.notify(error.message, "error");
				void this.cancel().catch((failure) =>
					ctx.ui.notify(String(failure), "error"),
				);
			}, config),
		);
		this.recording = recording;
		try {
			await recording;
		} catch (error) {
			this.clear();
			throw error;
		}
	}

	private end() {
		const recording = this.recording;
		const ctx = this.ctx;
		if (!recording || !ctx) return Promise.resolve();
		this.ending ??= recording
			.then(async (capture) => {
				if (this.cancelled) return capture.cancel();
				const wav = await capture.stop();
				if (this.cancelled) return;
				const { id, token } = await saveNativeAudio(wav);
				if (this.cancelled) return removeNativeAudio(id);
				this.deliver(ctx, token);
			})
			.finally(() => this.clear());
		return this.ending;
	}

	private deliver(ctx: ExtensionContext, token: string) {
		if (!this.sendModel) return appendDictationToEditor(ctx, token);
		try {
			const current = this.config(ctx).nativeAudio;
			const model = ctx.model;
			if (
				current.enabled &&
				current.sendOnFinish &&
				model?.provider === this.sendModel.provider &&
				model.id === this.sendModel.id
			)
				return this.send(token, ctx);
			ctx.ui.notify(
				"Model or dictation settings changed. Recording kept in draft.",
				"info",
			);
		} catch (error) {
			ctx.ui.notify(
				`Recording kept in draft. ${error instanceof Error ? error.message : String(error)}`,
				"warning",
			);
		}
		appendDictationToEditor(ctx, token);
	}

	private clear() {
		this.ctx?.ui.setStatus(status, undefined);
		this.ctx = undefined;
		this.sendModel = undefined;
		this.recording = undefined;
		this.ending = undefined;
	}
}
