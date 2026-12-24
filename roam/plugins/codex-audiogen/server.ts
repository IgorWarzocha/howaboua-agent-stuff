import { bool, defineFacet, obj } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { AudiogenSettingsKind } from "./contract.ts";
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

export default defineFacet((host) => {
	thingServer(host, AudiogenSettingsKind, {
		values: [SettingsValue],
		making: async (made, ctx) => {
			await SettingsValue.start(
				made.thing,
				await inheritedSettings(
					AudiogenSettingsKind,
					made,
					{ enabled: true },
					ctx,
				),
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
