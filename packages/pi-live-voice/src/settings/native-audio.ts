import { Input } from "@earendil-works/pi-tui";
import { normalizeNativeAudioSection } from "../config/schema.ts";
import type { NativeAudioSection, ProviderSettingField } from "../types.ts";

export function nativeAudioFields(
	nativeAudio: NativeAudioSection,
): ProviderSettingField[] {
	return [
		{
			tab: "Voice",
			id: "nativeAudio.enabled",
			label: "Native Audio Dictation",
			description:
				"Dictate to GPT-6.3 Astra through Codex as audio instead of text. Other models still transcribe.",
			currentValue: nativeAudio.enabled ? "on" : "off",
			values: ["off", "on"],
			apply: (value, config) => ({
				...config,
				nativeAudio: { ...config.nativeAudio, enabled: value === "on" },
			}),
		},
		{
			tab: "Voice",
			id: "nativeAudio.sendOnFinish",
			label: "Send on finish",
			description:
				"Send only the recording to Astra when you finish. Leave any existing draft untouched.",
			currentValue: nativeAudio.sendOnFinish ? "on" : "off",
			values: ["off", "on"],
			apply: (value, config) => ({
				...config,
				nativeAudio: { ...config.nativeAudio, sendOnFinish: value === "on" },
			}),
		},
		{
			tab: "Voice",
			id: "nativeAudio.liveDelegation",
			label: "Live handoff audio",
			description:
				"Send your latest spoken turn (up to 5 minutes) to Astra with Codex Live or GPT Live (API) tasks. Applies to new calls.",
			currentValue: nativeAudio.liveDelegation ? "on" : "off",
			values: ["off", "on"],
			apply: (value, config) => ({
				...config,
				nativeAudio: { ...config.nativeAudio, liveDelegation: value === "on" },
			}),
		},
		{
			tab: "Voice",
			id: "nativeAudio.retentionDays",
			label: "Keep recordings (days)",
			description:
				"How long to keep recordings on this host. Enter 1 to 365 days.",
			currentValue: String(nativeAudio.retentionDays),
			submenu: (current, back) => {
				const editor = new Input();
				editor.focused = true;
				editor.setValue(current);
				editor.onEscape = () => back();
				editor.onSubmit = (value) => back(value.trim());
				return editor;
			},
			apply: (value, config) => ({
				...config,
				nativeAudio: normalizeNativeAudioSection(
					{ retentionDays: Number(value) },
					config.nativeAudio,
					true,
				),
			}),
		},
	];
}
