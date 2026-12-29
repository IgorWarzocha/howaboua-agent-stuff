import { bool, defineFacet, obj } from "@earendil-works/pi-roam/v1";
import {
	serveRequestTypes,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { AskSettingsKind } from "./contract.ts";
import { askPlugin } from "./plugin.ts";
import { AskRequest } from "./inbox/request.ts";
import { inheritedSettings } from "./shared/roam-settings/inherited.ts";

const SettingsValue = askPlugin.thingValue(AskSettingsKind, "config", {
	version: 2,
	migrate(old, from) {
		if (from !== 1 || !old || typeof old !== "object" || Array.isArray(old))
			throw new Error("Invalid settings migration");
		return {
			enabled: old["enabled"] !== false,
			grill: old["grill"] !== false,
			fold: old["fold"] !== false,
		};
	},
	schema: obj({
		enabled: bool(),
		grill: bool(),
		fold: bool(),
	}),
	empty: {
		enabled: true,
		grill: true,
		fold: true,
	},
});

export default defineFacet((host, facet) => {
	serveRequestTypes(facet, [AskRequest]);
	thingServer(host, AskSettingsKind, {
		values: [SettingsValue],
		making: async (made, ctx) => {
			const inherited = await inheritedSettings(
				AskSettingsKind,
				made,
				{ enabled: true, grill: true, fold: true },
				ctx,
			);
			await SettingsValue.start(
				made.thing,
				{
					enabled: made.input.enabled ?? inherited.enabled,
					grill: made.input.grill ?? inherited.grill,
					fold: made.input.fold ?? inherited.fold,
				},
				ctx,
			);
		},
		implement: ({ thing, self }) => {
			const settings = SettingsValue.at(self, thing);
			return {
				enabled: () => self.derive([settings.value], ([s]) => s.enabled),
				grill: () => self.derive([settings.value], ([s]) => s.grill),
				fold: () => self.derive([settings.value], ([s]) => s.fold),
				setEnabled: async ({ enabled }, ctx) => {
					await settings.update((draft) => {
						draft.enabled = enabled;
						return draft;
					}, ctx);
					return enabled;
				},
				setConfig: async (input, ctx) => {
					let saved = {
						grill: true,
						fold: true,
					};
					await settings.update((draft) => {
						if (input.grill !== undefined) draft.grill = input.grill;
						if (input.fold !== undefined) draft.fold = input.fold;
						saved = {
							grill: draft.grill,
							fold: draft.fold,
						};
						return draft;
					}, ctx);
					return saved;
				},
			};
		},
	});
});
