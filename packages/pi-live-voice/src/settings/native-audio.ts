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
			label: "Native Audio",
			description:
				"With GPT-6.3 Astra through Codex, dictation adds a recording to your draft instead of text. Other models still transcribe.",
			currentValue: nativeAudio.enabled ? "on" : "off",
			values: ["off", "on"],
			apply: (value, config) => ({
				...config,
				nativeAudio: { ...config.nativeAudio, enabled: value === "on" },
			}),
		},
		{
			tab: "Voice",
			id: "nativeAudio.retentionDays",
			label: "Keep recordings (days)",
			description:
				"How long to keep Native Audio clips on this host. Enter 1 to 365 days.",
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
