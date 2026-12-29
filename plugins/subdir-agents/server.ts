// Server facet of howaboua.nested-agents-md: persists `NestedAgentsMdSettingsKind` configuration.

import { bool, defineFacet, obj } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { NestedAgentsMdSettingsKind } from "./contract.ts";
import { nestedAgentsPlugin } from "./plugin.ts";
import { inheritedSettings } from "./shared/roam-settings/inherited.ts";

const SettingsValue = nestedAgentsPlugin.thingValue(
	NestedAgentsMdSettingsKind,
	"config",
	{
		version: 2,
		migrate(old, from) {
			if (from !== 1 || !old || typeof old !== "object" || Array.isArray(old))
				throw new Error("Invalid settings migration");
			return { enabled: old["enabled"] !== false };
		},
		schema: obj({ enabled: bool() }),
		empty: { enabled: true },
	},
);

export default defineFacet((host, _self) => {
	thingServer(host, NestedAgentsMdSettingsKind, {
		values: [SettingsValue],
		making: async (made, ctx) => {
			await SettingsValue.start(
				made.thing,
				await inheritedSettings(
					NestedAgentsMdSettingsKind,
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
					await settings.update((draft) => {
						draft.enabled = enabled;
						return draft;
					}, ctx);
					return enabled;
				},
			};
		},
	});
});
