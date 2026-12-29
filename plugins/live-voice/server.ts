import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { checkValue, defineFacet } from "@earendil-works/pi-roam/v1";
import { Http, thingServer } from "@earendil-works/pi-roam/v1/server";
import { defaultPrompt, promptText } from "./prompt.ts";
import {
	DictationMode,
	DraftProvider,
	SendOnFinish,
	VoiceSettingsKind,
} from "./contract.ts";
import { audioWorkletPath, voicePlugin } from "./plugin.ts";
import { LAN_VOICE_AUDIO_WORKLET } from "./shared/browser/audio-worklet.ts";
import {
	defaultVoiceSettings,
	type VoiceSettings,
	schema,
	normalizeVoiceSettings,
} from "./settings.ts";
import { inheritedSettings } from "./shared/roam-settings/inherited.ts";
import { draftApproval } from "./draft-policy.ts";
import { serveDraftDictation } from "./draft-server.ts";

const settings = voicePlugin.thingValue(VoiceSettingsKind, "config", {
	version: 5,
	migrate(old, from) {
		// A shared choice is never a person's consent to send.
		const {
			dictationMode: _mode,
			sendOnFinish: _send,
			...shared
		} = old as VoiceSettings & {
			dictationMode?: string;
			sendOnFinish?: boolean;
		};
		if (from >= 3) {
			if (checkValue(schema, shared))
				throw new Error("Invalid Live Voice settings migration.");
			return shared;
		}
		// Each provider had its own prompt. Keep the one in use.
		const { prompts, systemPrompt, ...kept } = shared as VoiceSettings & {
			prompts?: Partial<
				Record<VoiceSettings["provider"], VoiceSettings["prompt"]>
			>;
			systemPrompt?: string;
		};
		const added = systemPrompt?.trim();
		const settings = {
			...kept,
			prompt:
				prompts?.[kept.provider] ??
				(added
					? {
							version: defaultPrompt.version,
							text: defaultPrompt.text + "\n\n" + added,
						}
					: null),
		};
		if (checkValue(schema, settings))
			throw new Error("Invalid Live Voice settings migration.");
		return settings;
	},
	schema,
	empty: defaultVoiceSettings,
});
export type SettingsStore = typeof settings;
export default defineFacet((host, self) => {
	self.contribute(Preferences, [DictationMode, SendOnFinish, DraftProvider]);
	serveDraftDictation(host, settings);
	thingServer(host, VoiceSettingsKind, {
		values: [settings, draftApproval],
		making: async (made, ctx) => {
			const { settings: start } = await inheritedSettings(
				VoiceSettingsKind,
				made,
				{ settings: defaultVoiceSettings },
				ctx,
			);
			await settings.start(made.thing, start, ctx);
		},
		implement: ({ thing, self }) => {
			const config = settings.at(self, thing);
			return {
				settings: () => config.value,
				setSettings: async (input, ctx) => {
					const saved = normalizeVoiceSettings(input);
					if (saved.prompt) promptText(saved.prompt.text);
					await config.update(() => saved, ctx);
					return saved;
				},
			};
		},
	});
	// Roam's CSP disallows blob scripts. Allow only this immutable program,
	// never a path prefix or content supplied by a caller.
	const source = new TextEncoder().encode(LAN_VOICE_AUDIO_WORKLET);
	self.contribute(Http, {
		scripts: [audioWorkletPath],
		routes: {
			["GET " + audioWorkletPath]: {
				public: true,
				handler: async () => ({
					kind: "bytes",
					mime: "text/javascript",
					size: source.length,
					read: async (offset, length) =>
						source.subarray(offset, offset + length),
				}),
			},
		},
	});
});
