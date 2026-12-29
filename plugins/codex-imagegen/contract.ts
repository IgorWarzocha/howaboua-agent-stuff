// Public contract of howaboua.imagegen: settings kind controlling route and OpenAI Images API defaults.

import {
	bool,
	editor,
	type IdOf,
	method,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { AgentTools } from "@earendil-works/pi-roam/v1/harness";
import {
	OUTPUT_FORMATS,
	API_MODELS,
	QUALITIES,
	COMPLEXITIES,
	DEFAULT_API_SETTINGS,
} from "./shared/image-options.ts";
import { messages } from "./messages.ts";
import { imagegenPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

export const ImagegenAccess = oneOf("codex", "openai");
export type ImagegenAccess = Static<typeof ImagegenAccess>;

export const ImagegenApiModel = oneOf(...API_MODELS);
export type ImagegenApiModel = Static<typeof ImagegenApiModel>;

export const ImagegenQuality = oneOf(...QUALITIES);
export type ImagegenQuality = Static<typeof ImagegenQuality>;

export const ImagegenComplexity = oneOf(...COMPLEXITIES);
export type ImagegenComplexity = Static<typeof ImagegenComplexity>;

export type { OutputFormat } from "./shared/image-options.ts";

export const DEFAULT_IMAGEGEN_CONFIG = {
	enabled: true,
	access: "codex" as ImagegenAccess,
	...DEFAULT_API_SETTINGS,
	codexModel: "",
};

/** Imagegen settings kind (`howaboua.imagegen.settings`). */
export const ImagegenSettingsKind = imagegenPlugin.thing("settings", {
	implements: AgentTools,
	version: 1,
	make: { atLeast: editor, for: "people" },
	override: true,
	state: {
		enabled: bool(),
		access: ImagegenAccess,
		model: ImagegenApiModel,
		quality: ImagegenQuality,
		complexity: ImagegenComplexity,
		codexModel: str({ max: 120 }),
	},
	methods: {
		setEnabled: method(obj({ enabled: bool() }), bool()),
		setAccess: method(obj({ access: ImagegenAccess }), ImagegenAccess),
		setApi: method(
			obj({
				model: ImagegenApiModel,
				quality: ImagegenQuality,
				complexity: ImagegenComplexity,
			}),
			obj({
				model: ImagegenApiModel,
				quality: ImagegenQuality,
				complexity: ImagegenComplexity,
			}),
		),
		setCodexModel: method(
			obj({ codexModel: str({ max: 120 }) }),
			str({ max: 120 }),
		),
	},
	ticks: {
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: [
				"enabled",
				"access",
				"model",
				"quality",
				"complexity",
				"codexModel",
			],
			atLeast: viewer,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: [
				"enabled",
				"access",
				"model",
				"quality",
				"complexity",
				"codexModel",
				"setEnabled",
				"setAccess",
				"setApi",
				"setCodexModel",
			],
			atLeast: editor,
		},
	},
	input: obj({
		enabled: opt(bool()),
		access: opt(ImagegenAccess),
		model: opt(ImagegenApiModel),
		quality: opt(ImagegenQuality),
		complexity: opt(ImagegenComplexity),
		codexModel: opt(str({ max: 120 })),
	}),
	seed: { name: "Imagegen", input: {} },
});

export type ImagegenSettingsId = IdOf<typeof ImagegenSettingsKind>;
export const ImagegenSettingsId = str<ImagegenSettingsId>();

export const ImageView = imagegenPlugin.view("image");
export const ImageData = obj({ format: oneOf(...OUTPUT_FORMATS), data: str() });
export const ImageKind = imagegenPlugin.thing("image", {
	version: 1,
	make: { atLeast: editor },
	state: {},
	input: ImageData,
	methods: { readImage: method(obj({}), ImageData) },
	ticks: {
		read: {
			label: messages.message("read"),
			gives: ["readImage"],
			atLeast: viewer,
		},
	},
});
export type ImageId = IdOf<typeof ImageKind>;
export const ImageId = str<ImageId>();
