import { CONFIG_DIR_NAME } from "@earendil-works/pi-coding-agent";
import { normalizeTaskDelegationModel } from "../../config/model-reference.ts";
import { normalizeVoiceContextReasoning } from "../../config/schema.ts";
import { createAudioDevicePicker } from "../../shared/device-picker.ts";
import {
	getRealtimeSystemPromptPath,
	REALTIME_SYSTEM_PROMPT_BASENAME,
} from "../../shared/realtime-prompt-paths.ts";
import {
	CURRENT_PI_MODEL,
	DEFAULT_MODEL,
	textModelPicker,
} from "../../settings/text-model-picker.ts";
import { collectVoiceTools } from "../../tools.ts";
import {
	OPENAI_SPEECH_EAGERNESS_LEVELS,
	OPENAI_VOICE_CHOICES,
	OPENAI_VOICE_MODEL_OPTIONS,
	OPENAI_VOICE_MODELS,
	type ProviderSettingField,
	type ProviderSettingsContext,
	type ProviderSettingsDescriptor,
	VOICE_CONTEXT_REASONING_LEVELS,
	type VoiceConfig,
} from "../../types.ts";
import { ApiProviderPicker } from "./api-provider-picker.ts";
import { listNativeAudioDevices } from "./devices.ts";
import { hasRealtimeWebSearch } from "./realtime-web-search.ts";
import { getCodexVoiceSystemPromptChangelogPath } from "./system-prompt.ts";

function formatVoiceName(voice: string): string {
	return `${voice.slice(0, 1).toUpperCase()}${voice.slice(1)}`;
}

export function createOpenAISettingsDescriptor(): ProviderSettingsDescriptor {
	return {
		provider: "openai",
		label: "OpenAI",
		subtitle: "Codex Live, GPT Live & OpenAI Realtime",
		buildFields(
			config: VoiceConfig,
			context: ProviderSettingsContext,
		): ProviderSettingField[] {
			const openai = config.openai;
			const { kind } = OPENAI_VOICE_MODEL_OPTIONS[openai.model];
			const apiModel = kind !== "codex";
			const webSearchAvailable = hasRealtimeWebSearch(context.pi);

			const fields: ProviderSettingField[] = [
				{
					tab: "Voice",
					id: "openai-model",
					label: "Voice model",
					description:
						"Codex Live uses your Codex login. API models require an API key and are billed separately. Applies on the next call.",
					currentValue: OPENAI_VOICE_MODEL_OPTIONS[openai.model].label,
					values: OPENAI_VOICE_MODELS.map(
						(model) => OPENAI_VOICE_MODEL_OPTIONS[model].label,
					),
					rebuildOnChange: true,
					apply: (value, current) => ({
						...current,
						openai: {
							...current.openai,
							model:
								OPENAI_VOICE_MODELS.find(
									(model) => OPENAI_VOICE_MODEL_OPTIONS[model].label === value,
								) ?? current.openai.model,
						},
					}),
				},
				...(apiModel
					? [
							{
								tab: "Voice" as const,
								id: "openai-api-provider",
								label: "API provider",
								description:
									"Exact Pi provider name. Uses its API key and endpoint on the next call. Default: openai.",
								currentValue: openai.apiProvider,
								submenu: (value: string, back: (value?: string) => void) => {
									context.setInSubmenu(true);
									return new ApiProviderPicker(
										value,
										(selected) => {
											context.setInSubmenu(false);
											back(selected);
										},
										context.theme,
									);
								},
								apply: (value: string, current: VoiceConfig) => ({
									...current,
									openai: { ...current.openai, apiProvider: value },
								}),
							},
						]
					: []),
				...(["primary", "alternate"] as const).map(
					(role): ProviderSettingField => {
						const choices = OPENAI_VOICE_CHOICES[kind];
						const key = choices[role];
						return {
							tab: "Voice",
							id:
								role === "primary" ? "openai-voice" : "openai-alternate-voice",
							label: role === "primary" ? "Primary voice" : "Alternate voice",
							description:
								"Applies on the next call. Session voice transfers alternate between these voices.",
							currentValue: formatVoiceName(openai[key]),
							values: choices.voices.map(formatVoiceName),
							apply: (value, current) => {
								const name = choices.voices.find(
									(voice) => voice === value.toLowerCase(),
								);
								if (!name) return current;
								return {
									...current,
									openai: { ...current.openai, [key]: name },
								};
							},
						};
					},
				),
				...(["inputDevice", "outputDevice"] as const).map(
					(key): ProviderSettingField => ({
						tab: "Voice",
						id: `openai-${key}`,
						label: key === "inputDevice" ? "Microphone" : "Speaker",
						description:
							"Native audio only; applies on the next local start. Browser and handed-off audio keep their own devices.",
						currentValue: openai[key] ?? "System default",
						submenu: (_value, back) => {
							context.setInSubmenu(true);
							return createAudioDevicePicker({
								title: key === "inputDevice" ? "Microphone" : "Speaker",
								current: openai[key],
								loadDevices: async (signal) => {
									const devices = await listNativeAudioDevices(
										signal,
										openai.customRustBinariesDir,
									);
									const available =
										key === "inputDevice" ? devices.inputs : devices.outputs;
									return available.map((device) => ({
										id: device.id,
										label:
											device.name +
											(device.is_default ? " (system default)" : ""),
										description: device.id,
									}));
								},
								done: (selected) => {
									context.setInSubmenu(false);
									back(selected);
								},
								theme: context.theme,
								requestRender: () => context.tui.requestRender(),
								footerHint:
									"Applies on the next local voice or dictation start. Browser audio uses browser devices; handed-off audio stays on its source",
							});
						},
						apply: (value, current) => {
							const next = { ...current.openai, audioSetupCompleted: true };
							if (value) next[key] = value;
							else delete next[key];
							return { ...current, openai: next };
						},
					}),
				),
				{
					tab: "Voice",
					id: "openai-auto-resume",
					label: "Auto-resume realtime voice",
					description:
						"Try to start a replacement when an established voice call drops.",
					currentValue: openai.autoResumeRealtime ? "on" : "off",
					values: ["off", "on"],
					apply: (value, current) => ({
						...current,
						openai: { ...current.openai, autoResumeRealtime: value === "on" },
					}),
				},
				...(kind === "live"
					? [
							{
								tab: "Voice" as const,
								id: "openai-speech-eagerness",
								label: "Speech eagerness",
								description:
									"Low waits longer during pauses. High replies sooner. Applies on the next call.",
								currentValue: openai.speechEagerness,
								values: [...OPENAI_SPEECH_EAGERNESS_LEVELS],
								apply: (value: string, current: VoiceConfig) => ({
									...current,
									openai: {
										...current.openai,
										speechEagerness:
											OPENAI_SPEECH_EAGERNESS_LEVELS.find(
												(level) => level === value,
											) ?? current.openai.speechEagerness,
									},
								}),
							},
						]
					: []),
				...(kind === "codex"
					? [
							{
								tab: "Voice" as const,
								id: "openai-delegation-ack",
								label: "Speak delegation acknowledgements",
								currentValue: openai.delegationAcknowledgements ? "on" : "off",
								values: ["off", "on"],
								apply: (value: string, current: VoiceConfig) => ({
									...current,
									openai: {
										...current.openai,
										delegationAcknowledgements: value === "on",
									},
								}),
							},
						]
					: []),
				// Context tab (provider-specific delegation fields)
				...(kind !== "realtime"
					? [
							{
								tab: "Context" as const,
								id: "openai-task-delegation-model",
								label: "Task delegation model",
								currentValue: openai.taskDelegationModel,
								submenu: textModelPicker(context, "Task delegation model", [
									DEFAULT_MODEL,
									CURRENT_PI_MODEL,
								]),
								apply: (value: string, current: VoiceConfig) => {
									const selected = normalizeTaskDelegationModel(value);
									if (!selected) return undefined;
									return {
										...current,
										openai: {
											...current.openai,
											taskDelegationModel: selected,
										},
									};
								},
							},
							{
								tab: "Context" as const,
								id: "openai-task-delegation-reasoning",
								label: "Task delegation reasoning",
								currentValue: openai.taskDelegationReasoning,
								values: [...VOICE_CONTEXT_REASONING_LEVELS],
								apply: (value: string, current: VoiceConfig) => ({
									...current,
									openai: {
										...current.openai,
										taskDelegationReasoning:
											normalizeVoiceContextReasoning(value),
									},
								}),
							},
						]
					: []),
				// LAN / Tools tab (top-level LAN settings live in modal.ts)
				...(kind === "realtime"
					? [
							{
								tab: "LAN / Tools" as const,
								id: "openai-web-search",
								label: "Realtime web search",
								description: !webSearchAvailable
									? "Web Run is not loaded. Load @howaboua/pi-codex-web-run and configure its account, or leave search off."
									: "Requires @howaboua/pi-codex-web-run and its account setup. Applies on the next call.",
								currentValue: openai.webSearch ? "on" : "off",
								values: ["off", "on"],
								apply: (value: string, current: VoiceConfig) => ({
									...current,
									openai: { ...current.openai, webSearch: value === "on" },
								}),
							},
						]
					: []),
			];
			return fields;
		},
		buildToolsSummary(context: ProviderSettingsContext): string[] {
			try {
				const registry = collectVoiceTools(context.pi, "openai");
				if (registry.definitions.length === 0)
					return ["Registered custom voice tools: none"];
				return [
					`Registered custom voice tools (${registry.definitions.length}): ${registry.definitions.map((tool) => tool.name).join(", ")}`,
				];
			} catch (error) {
				return [
					`Voice tools error: ${error instanceof Error ? error.message : String(error)}`,
				];
			}
		},
		buildDetails(config: VoiceConfig): string[] {
			const openai = config.openai;
			return [
				`Audio: input ${openai.inputDevice ?? "system default"} · output ${openai.outputDevice ?? "system default"}`,
			];
		},
		buildHelpLines(): string[] {
			return [
				"OpenAI voice models: Codex Live 1.2 (legacy /login openai-codex), GPT Live 1.2, realtime-2.1, realtime-2.1-mini (API key).",
				"Dictation uses /login openai-codex independently of the selected voice model.",
				`Realtime prompt: ${getRealtimeSystemPromptPath()}`,
				`Project prompt append: ${CONFIG_DIR_NAME}/${REALTIME_SYSTEM_PROMPT_BASENAME}`,
				`Prompt changelog: ${getCodexVoiceSystemPromptChangelogPath()}`,
			];
		},
	};
}
