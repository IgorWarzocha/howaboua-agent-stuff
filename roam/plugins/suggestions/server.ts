import { bool, defineFacet, obj } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { Instructions, SuggestionModel, SuggestionsKind } from "./contract.ts";
import { suggestionsPlugin } from "./plugin.ts";
import { DEFAULT_INSTRUCTIONS } from "./shared/instructions.ts";
import { inheritedSettings } from "./shared/roam-settings/inherited.ts";

const defaults: {
	enabled: boolean;
	model: SuggestionModel;
	instructions: string;
} = { enabled: false, model: null, instructions: DEFAULT_INSTRUCTIONS };
const settings = suggestionsPlugin.thingValue(SuggestionsKind, "config", {
	version: 1,
	schema: obj({
		enabled: bool(),
		model: SuggestionModel,
		instructions: Instructions,
	}),
	empty: defaults,
});

export default defineFacet((host) => {
	thingServer(host, SuggestionsKind, {
		values: [settings],
		making: async (made, ctx) => {
			await settings.start(
				made.thing,
				await inheritedSettings(SuggestionsKind, made, defaults, ctx),
				ctx,
			);
		},
		implement: ({ self, thing }) => {
			const config = settings.at(self, thing);
			return {
				enabled: () => self.derive([config.value], ([value]) => value.enabled),
				model: () => self.derive([config.value], ([value]) => value.model),
				instructions: () =>
					self.derive([config.value], ([value]) => value.instructions),
				setEnabled: async ({ enabled }, ctx) => {
					await config.update((value) => ({ ...value, enabled }), ctx);
					return null;
				},
				setModel: async ({ model }, ctx) => {
					await config.update((value) => ({ ...value, model }), ctx);
					return null;
				},
				setInstructions: async ({ instructions }, ctx) => {
					await config.update((value) => ({ ...value, instructions }), ctx);
					return null;
				},
			};
		},
	});
});
