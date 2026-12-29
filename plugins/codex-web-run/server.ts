import { bool, defineFacet, obj } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { SearchModel, WebSettingsKind } from "./contract.ts";
import { webPlugin } from "./plugin.ts";
import { DEFAULT_WEB_SEARCH_MODEL } from "./shared/request.ts";
import { inheritedSettings } from "./shared/roam-settings/inherited.ts";

const DEFAULTS = { enabled: true, model: DEFAULT_WEB_SEARCH_MODEL };

const SettingsValue = webPlugin.thingValue(WebSettingsKind, "config", {
	version: 3,
	schema: obj({ enabled: bool(), model: SearchModel }),
	empty: DEFAULTS,
	migrate(old) {
		if (
			!old ||
			typeof old !== "object" ||
			!("enabled" in old) ||
			typeof old["enabled"] !== "boolean"
		)
			throw new Error("Invalid Web settings");
		return { ...DEFAULTS, enabled: old["enabled"] };
	},
});

export default defineFacet((host) => {
	thingServer(host, WebSettingsKind, {
		values: [SettingsValue],
		making: async (made, ctx) => {
			await SettingsValue.start(
				made.thing,
				await inheritedSettings(WebSettingsKind, made, DEFAULTS, ctx),
				ctx,
			);
		},
		implement: ({ thing, self }) => {
			const settings = SettingsValue.at(self, thing);
			return {
				enabled: () => self.derive([settings.value], ([s]) => s.enabled),
				setEnabled: async ({ enabled }, ctx) => {
					await settings.update((value) => ({ ...value, enabled }), ctx);
					return enabled;
				},
				model: () => self.derive([settings.value], ([s]) => s.model),
				setModel: async ({ model }, ctx) => {
					await settings.update((value) => ({ ...value, model }), ctx);
					return model;
				},
			};
		},
	});
});
