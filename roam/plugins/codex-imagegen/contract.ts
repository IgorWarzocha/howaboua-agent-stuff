// Public contract of howaboua.imagegen: settings kind controlling route and OpenAI Images API defaults.

import {
	admin,
	bool,
	editor,
	type IdOf,
	method,
	obj,
	oneOf,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { AgentTools } from "@earendil-works/pi-roam/v1/harness";
import { OUTPUT_FORMATS } from "./shared/image-options.ts";
import { messages } from "./messages.ts";
import { imagegenPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

export const ImagegenAccess = oneOf("codex", "openai");
export type ImagegenAccess = Static<typeof ImagegenAccess>;

export const ImagegenApiModel = oneOf(
	"gpt-image-2.6-flare",
	"gpt-image-2.6-sunburst",
);
export type ImagegenApiModel = Static<typeof ImagegenApiModel>;

export const ImagegenQuality = oneOf(
	"auto",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
);
export type ImagegenQuality = Static<typeof ImagegenQuality>;

export const ImagegenComplexity = oneOf("low", "medium", "high");
export type ImagegenComplexity = Static<typeof ImagegenComplexity>;

export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

export const DEFAULT_IMAGEGEN_CONFIG = {
	enabled: true,
	access: "codex" as ImagegenAccess,
	model: "gpt-image-2.6-flare" as ImagegenApiModel,
	quality: "auto" as ImagegenQuality,
	complexity: "high" as ImagegenComplexity,
	codexModel: "",
};

/** Imagegen settings kind (`howaboua.imagegen.settings`). */
export const ImagegenSettingsKind = imagegenPlugin.thing("settings", {
	implements: AgentTools,
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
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
	input: obj({}),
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
