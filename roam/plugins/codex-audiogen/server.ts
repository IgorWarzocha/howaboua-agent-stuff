import {
	bool,
	defineFacet,
	nul,
	num,
	obj,
	oneOf,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	AudiogenSettingsKind,
	AudioKind,
	AudioStateData,
	MAX_AUDIO_LATENTS_BASE64_BYTES,
} from "./contract.ts";
import { audiogenPlugin } from "./plugin.ts";
import { inheritedSettings } from "./shared/roam-settings/inherited.ts";

const SettingsValue = audiogenPlugin.thingValue(
	AudiogenSettingsKind,
	"config",
	{
		version: 1,
		schema: obj({ enabled: bool() }),
		empty: { enabled: true },
	},
);

const AudioClip = audiogenPlugin.thingValue(AudioKind, "clip", {
	version: 1,
	schema: obj({
		format: oneOf("wav"),
		data: str(),
		durationSeconds: union([num(), nul()]),
		summary: str(),
		taskId: union([str(), nul()]),
		voiceId: union([str(), nul()]),
	}),
	empty: {
		format: "wav" as const,
		data: "",
		durationSeconds: null,
		summary: "",
		taskId: null,
		voiceId: null,
	},
});

const AudioLatents = audiogenPlugin.thingValue(AudioKind, "latents", {
	version: 1,
	schema: AudioStateData,
	empty: { stateData: null },
});

export default defineFacet((host) => {
	thingServer(host, AudioKind, {
		values: [AudioClip, AudioLatents],
		making: async ({ thing, input }, ctx) => {
			await AudioClip.start(
				thing,
				{
					format: input.format,
					data: input.data,
					durationSeconds: input.durationSeconds ?? null,
					summary: input.summary ?? "",
					taskId: input.taskId ?? null,
					voiceId: input.voiceId ?? null,
				},
				ctx,
			);
			const stateData =
				input.stateData !== undefined &&
				input.stateData.length > 0 &&
				input.stateData.length <= MAX_AUDIO_LATENTS_BASE64_BYTES
					? input.stateData
					: null;
			await AudioLatents.start(thing, { stateData }, ctx);
		},
		implement: ({ thing, self }) => {
			const clip = AudioClip.at(self, thing);
			const latents = AudioLatents.at(self, thing);
			return {
				durationSeconds: () =>
					self.derive([clip.value], ([c]) => c.durationSeconds),
				summary: () => self.derive([clip.value], ([c]) => c.summary),
				hasState: () =>
					self.derive([latents.value], ([l]) => l.stateData !== null),
				readAudio: async () => {
					const c = clip.value.value;
					return {
						format: c.format,
						data: c.data,
						durationSeconds: c.durationSeconds,
						summary: c.summary,
					};
				},
				readState: async () => ({
					stateData: latents.value.value.stateData,
				}),
			};
		},
	});
	thingServer(host, AudiogenSettingsKind, {
		values: [SettingsValue],
		making: async (made, ctx) => {
			const inherited = await inheritedSettings(
				AudiogenSettingsKind,
				made,
				{ enabled: true },
				ctx,
			);
			await SettingsValue.start(
				made.thing,
				{ enabled: made.input.enabled ?? inherited.enabled },
				ctx,
			);
		},
		implement: ({ thing, self }) => {
			const settings = SettingsValue.at(self, thing);
			return {
				enabled: () => self.derive([settings.value], ([s]) => s.enabled),
				setEnabled: async ({ enabled }, ctx) => {
					await settings.update(() => ({ enabled }), ctx);
					return enabled;
				},
			};
		},
	});
});
