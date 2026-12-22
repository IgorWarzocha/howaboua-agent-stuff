import { bool, defineFacet, obj } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { WebSettingsKind } from "./contract.ts";
import { webPlugin } from "./plugin.ts";

const SettingsValue = webPlugin.thingValue(WebSettingsKind, "config", {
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
			throw new Error("Invalid Web settings");
		return { enabled: old["enabled"] };
	},
});

export default defineFacet((host) => {
	thingServer(host, WebSettingsKind, {
		values: [SettingsValue],
		making: async ({ thing }, ctx) => {
			await SettingsValue.start(thing, { enabled: true }, ctx);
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
