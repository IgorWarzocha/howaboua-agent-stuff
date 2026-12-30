import { defineFacet, obj, str } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { PersonalReactions } from "./personal.ts";
import { PickerPreferences } from "./picker.ts";
import { ReactionsSettingsKind, readReactions } from "./contract.ts";
import { reactionsPlugin } from "./plugin.ts";
import { defaultReactions } from "./shared/settings.ts";
import { inheritedSettings } from "./shared/roam-settings/inherited.ts";

const defaults = { reactions: JSON.stringify(defaultReactions, null, 2) };
const settings = reactionsPlugin.thingValue(ReactionsSettingsKind, "config", {
	version: 1,
	schema: obj({ reactions: str() }),
	empty: defaults,
});

export default defineFacet((host, self) => {
	self.contribute(Preferences, [PickerPreferences, PersonalReactions]);
	thingServer(host, ReactionsSettingsKind, {
		values: [settings],
		making: async (made, ctx) => {
			await settings.start(
				made.thing,
				await inheritedSettings(ReactionsSettingsKind, made, defaults, ctx),
				ctx,
			);
		},
		implement: ({ thing, self }) => {
			const config = settings.at(self, thing);
			return {
				reactions: () =>
					self.derive([config.value], ([value]) => value.reactions),
				setReactions: async ({ reactions }, ctx) => {
					const saved = JSON.stringify(readReactions(reactions), null, 2);
					await config.update(() => ({ reactions: saved }), ctx);
					return saved;
				},
			};
		},
	});
});
