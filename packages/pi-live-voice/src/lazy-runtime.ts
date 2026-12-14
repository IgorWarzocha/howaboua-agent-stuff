import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { LocalNativeAudio } from "./native-audio/local.ts";
import { supportsNativeAudio } from "./native-audio/submission.ts";
import type {
	VoiceConfig,
	VoiceProviderId,
	VoiceProviderRuntime,
	VoiceProviderRuntimeDeps,
} from "./types.ts";

export class LazyVoiceRuntime {
	readonly nativeAudio: LocalNativeAudio;
	private readonly deps: VoiceProviderRuntimeDeps;
	private readonly onConfigUpdated: (config: VoiceConfig) => void;
	private loadedProvider: VoiceProviderId | undefined;
	private runtime: VoiceProviderRuntime | undefined;
	private switching = false;
	private queue: Promise<unknown> = Promise.resolve();

	constructor(
		deps: VoiceProviderRuntimeDeps,
		nativeAudio: LocalNativeAudio,
		onConfigUpdated: (config: VoiceConfig) => void,
	) {
		this.deps = deps;
		this.nativeAudio = nativeAudio;
		this.onConfigUpdated = onConfigUpdated;
	}

	current(): VoiceProviderRuntime | undefined {
		return this.runtime;
	}

	isSwitching(): boolean {
		return this.switching;
	}

	isAnyVoiceActive(): boolean {
		return Boolean(
			this.nativeAudio.active ||
			(this.runtime && (this.runtime.isActive() || this.runtime.isBusy())),
		);
	}

	async dictation(
		ctx: ExtensionContext,
	): Promise<Pick<VoiceProviderRuntime, "handleShortcut" | "handleDictate">> {
		if (this.nativeAudio.active) return this.nativeAudio;
		const config = this.deps.getEffectiveConfig(ctx);
		if (
			ctx.mode === "tui" &&
			config.nativeAudio.enabled &&
			supportsNativeAudio(this.deps.pi, ctx) &&
			!this.isAnyVoiceActive()
		) {
			if (this.deps.lan.isAudioBusy())
				throw new Error("Stop browser audio before recording locally.");
			return this.nativeAudio;
		}
		return this.getRuntime(config.provider);
	}

	private serialize<T>(action: () => Promise<T>): Promise<T> {
		const next = this.queue.then(action, action);
		this.queue = next.catch(() => {});
		return next;
	}

	async getRuntime(providerId: VoiceProviderId): Promise<VoiceProviderRuntime> {
		if (this.nativeAudio.active)
			throw new Error("Finish recording audio first.");
		if (!this.switching && this.loadedProvider === providerId && this.runtime) {
			return this.runtime;
		}
		return this.serialize(async () => {
			if (this.loadedProvider === providerId && this.runtime) {
				return this.runtime;
			}
			this.switching = true;
			try {
				if (this.runtime) {
					const previous = this.runtime;
					this.runtime = undefined;
					this.loadedProvider = undefined;
					await previous.dispose();
				}
				const next = await this.loadProvider(providerId);
				this.runtime = next;
				this.loadedProvider = providerId;
				return next;
			} finally {
				this.switching = false;
			}
		});
	}

	async switchProvider(nextProvider: VoiceProviderId): Promise<VoiceConfig> {
		if (this.nativeAudio.active)
			throw new Error("Finish recording audio first.");
		return this.serialize(async () => {
			this.switching = true;
			try {
				if (this.runtime && this.loadedProvider !== nextProvider) {
					const previous = this.runtime;
					this.runtime = undefined;
					this.loadedProvider = undefined;
					await previous.dispose();
				}
				const current = this.deps.getGlobalConfig();
				const updated: VoiceConfig = {
					...current,
					provider: nextProvider,
				};
				const result = this.deps.writeGlobalConfig(updated);
				if (!result.ok) {
					throw new Error(`Could not save voice settings: ${result.error}`);
				}
				this.onConfigUpdated(updated);
				return updated;
			} finally {
				this.switching = false;
			}
		});
	}

	async dispose(): Promise<void> {
		await this.nativeAudio.cancel();
		return this.serialize(async () => {
			this.switching = true;
			try {
				const previous = this.runtime;
				this.runtime = undefined;
				this.loadedProvider = undefined;
				if (previous) await previous.dispose();
			} finally {
				this.switching = false;
			}
		});
	}

	private async loadProvider(
		providerId: VoiceProviderId,
	): Promise<VoiceProviderRuntime> {
		if (providerId === "gemini") {
			const { createGeminiVoiceRuntime } =
				await import("./providers/gemini/runtime.ts");
			return createGeminiVoiceRuntime(this.deps);
		}
		if (providerId === "grok") {
			const { createGrokVoiceRuntime } =
				await import("./providers/grok/runtime.ts");
			return createGrokVoiceRuntime(this.deps);
		}
		const { createOpenAIVoiceRuntime } =
			await import("./providers/openai/runtime.ts");
		return createOpenAIVoiceRuntime(this.deps);
	}
}
