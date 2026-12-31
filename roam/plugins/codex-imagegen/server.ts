// Server facet of howaboua.imagegen: persists settings and immutable Image originals.

import { bool, defineFacet, obj, str } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	DEFAULT_IMAGEGEN_CONFIG,
	ImageKind,
	ImageData,
	type OutputFormat,
	ImagegenAccess,
	ImagegenApiModel,
	ImagegenComplexity,
	ImagegenQuality,
	ImagegenSettingsKind,
} from "./contract.ts";
import { imagegenPlugin } from "./plugin.ts";
import { inheritedSettings } from "./shared/roam-settings/inherited.ts";

const SettingsValue = imagegenPlugin.thingValue(
	ImagegenSettingsKind,
	"config",
	{
		version: 1,
		schema: obj({
			enabled: bool(),
			access: ImagegenAccess,
			model: ImagegenApiModel,
			quality: ImagegenQuality,
			complexity: ImagegenComplexity,
			codexModel: str({ max: 120 }),
		}),
		empty: DEFAULT_IMAGEGEN_CONFIG,
	},
);

const Original = imagegenPlugin.thingValue(ImageKind, "original", {
	version: 1,
	schema: ImageData,
	empty: { format: "png" as OutputFormat, data: "" },
});

export default defineFacet((host, _self) => {
	thingServer(host, ImageKind, {
		values: [Original],
		making: async ({ thing, input }, ctx) => {
			await Original.start(thing, input, ctx);
		},
		implement: ({ thing, self }) => {
			const original = Original.at(self, thing);
			return { readImage: async () => original.value.value };
		},
	});
	thingServer(host, ImagegenSettingsKind, {
		values: [SettingsValue],
		making: async (made, ctx) => {
			const inherited = await inheritedSettings(
				ImagegenSettingsKind,
				made,
				DEFAULT_IMAGEGEN_CONFIG,
				ctx,
			);
			const { input } = made;
			await SettingsValue.start(
				made.thing,
				{
					enabled: input.enabled ?? inherited.enabled,
					access: input.access ?? inherited.access,
					model: input.model ?? inherited.model,
					quality: input.quality ?? inherited.quality,
					complexity: input.complexity ?? inherited.complexity,
					codexModel:
						input.codexModel !== undefined
							? input.codexModel.trim()
							: inherited.codexModel,
				},
				ctx,
			);
		},
		implement: ({ thing, self }) => {
			const settings = SettingsValue.at(self, thing);
			return {
				enabled: () => self.derive([settings.value], ([s]) => s.enabled),
				access: () => self.derive([settings.value], ([s]) => s.access),
				model: () => self.derive([settings.value], ([s]) => s.model),
				quality: () => self.derive([settings.value], ([s]) => s.quality),
				complexity: () => self.derive([settings.value], ([s]) => s.complexity),
				codexModel: () => self.derive([settings.value], ([s]) => s.codexModel),
				setEnabled: async ({ enabled }, ctx) => {
					await settings.update((draft) => {
						draft.enabled = enabled;
						return draft;
					}, ctx);
					return enabled;
				},
				setAccess: async ({ access }, ctx) => {
					await settings.update((draft) => {
						draft.access = access;
						return draft;
					}, ctx);
					return access;
				},
				setApi: async ({ model, quality, complexity }, ctx) => {
					await settings.update((draft) => {
						draft.model = model;
						draft.quality = quality;
						draft.complexity = complexity;
						return draft;
					}, ctx);
					return { model, quality, complexity };
				},
				setCodexModel: async ({ codexModel }, ctx) => {
					const trimmed = codexModel.trim();
					await settings.update((draft) => {
						draft.codexModel = trimmed;
						return draft;
					}, ctx);
					return trimmed;
				},
			};
		},
	});
});
