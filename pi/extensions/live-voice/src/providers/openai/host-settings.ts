import { writeVoiceConfig } from "../../config/store.ts";
import { createUnifiedLanSettings } from "../../lan/settings-core.ts";
import type {
	HostSettingsIdentity,
	HostSettingsModelEntry,
	HostSettingsResult,
	VoiceConfig,
} from "../../types.ts";

export function handleOpenAIHostSettings(options: {
	full: VoiceConfig;
	configPath: string;
	models: HostSettingsModelEntry[];
	patch?: Record<string, unknown> | undefined;
	identity: HostSettingsIdentity;
}): HostSettingsResult {
	let current = options.full;
	const settings = createUnifiedLanSettings({
		readConfig: () => current,
		writeConfig(next) {
			const result = writeVoiceConfig(next, options.configPath);
			if (!result.ok) {
				throw new Error(
					"Could not save voice settings; check the config file permissions and retry",
				);
			}
			current = next;
		},
		models: () => options.models,
		scope: () => "Global",
	});
	const full =
		options.patch === undefined
			? settings.settings()
			: settings.configureSettings({ openai: options.patch });
	return {
		config: { ...full.openai.config, nativeAudio: current.nativeAudio },
		voices: full.openai.voices,
		liveVoices: full.openai.liveVoices,
		speechEagernessLevels: full.openai.speechEagernessLevels,
		voiceModels: full.openai.voiceModels,
		realtimeVoices: full.openai.realtimeVoices,
		contextModels: full.contextModels,
		contextReasoningLevels: full.openai.contextReasoningLevels,
		webSearchAvailable: full.webSearchAvailable,
		scope: "Global",
		identity: options.identity,
		activeProvider: current.provider,
	};
}
