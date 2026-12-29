import { bool, defineFacet, obj } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { SitesSettingsKind } from "./contract.ts";
import { sitesPlugin } from "./plugin.ts";
import { inheritedSettings } from "./shared/roam-settings/inherited.ts";

const SettingsValue = sitesPlugin.thingValue(SitesSettingsKind, "config", {
	version: 2,
	schema: obj({ enabled: bool() }),
	empty: { enabled: true },
	migrate(old) {
		if (
			!old ||
			typeof old !== "object" ||
			!("enabled" in old) ||
			typeof old["enabled"] !== "boolean"
		)
			throw new Error("Invalid ChatGPT Sites settings");
		return { enabled: old["enabled"] };
	},
});

export default defineFacet((host) => {
	thingServer(host, SitesSettingsKind, {
		values: [SettingsValue],
		making: async (made, ctx) => {
			const inherited = await inheritedSettings(
				SitesSettingsKind,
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
