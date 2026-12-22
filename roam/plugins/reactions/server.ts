import { defineFacet, obj, str } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ReactionsSettingsKind, readReactions } from "./contract.ts";
import { reactionsPlugin } from "./plugin.ts";
import { defaultReactions } from "./shared/settings.ts";

const defaults = { reactions: JSON.stringify(defaultReactions, null, 2) };
const settings = reactionsPlugin.thingValue(ReactionsSettingsKind, "config", {
	version: 1,
	schema: obj({ reactions: str() }),
	empty: defaults,
});

export default defineFacet((host) => {
	thingServer(host, ReactionsSettingsKind, {
		values: [settings],
		making: async ({ thing }, ctx) => {
			await settings.start(thing, defaults, ctx);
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
