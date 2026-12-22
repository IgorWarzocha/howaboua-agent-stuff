import { checkValue, defineFacet } from "@earendil-works/pi-roam/v1";
import { Http, thingServer } from "@earendil-works/pi-roam/v1/server";
import { promptInstructions } from "./prompt.ts";
import { VoiceSettingsKind } from "./contract.ts";
import { audioWorkletPath, voicePlugin } from "./plugin.ts";
import { LAN_VOICE_AUDIO_WORKLET } from "./shared/browser/audio-worklet.ts";
import {
	defaultVoiceSettings,
	type VoiceSettings,
	schema,
	normalizeVoiceSettings,
} from "./settings.ts";

const settings = voicePlugin.thingValue(VoiceSettingsKind, "config", {
	version: 2,
	migrate(old, from) {
		// Both new fields are optional. Preserve the stored provider and prompts.
		if (from !== 1 || checkValue(schema, old))
			throw new Error("Invalid Live Voice settings migration.");
		return old as VoiceSettings;
	},
	schema,
	empty: defaultVoiceSettings,
});
export default defineFacet((host, self) => {
	thingServer(host, VoiceSettingsKind, {
		values: [settings],
		making: async ({ thing }, ctx) => {
			await settings.start(thing, defaultVoiceSettings, ctx);
		},
		implement: ({ thing, self }) => {
			const config = settings.at(self, thing);
			return {
				settings: () => config.value,
				setSettings: async (input, ctx) => {
					const saved = normalizeVoiceSettings(input);
					for (const value of Object.values(saved.prompts ?? {}))
						if (value) promptInstructions(value.text);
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
