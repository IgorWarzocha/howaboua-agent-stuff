export const IMAGE_MODEL = "gpt-image-2.5";
export const MAX_EDIT_IMAGES = 5;
export const OUTPUT_FORMATS = ["png", "jpeg", "webp", "gif", "svg"] as const;

export type OutputFormat = (typeof OUTPUT_FORMATS)[number];
export const API_MODELS = [
	"gpt-image-2.6-flare",
	"gpt-image-2.6-sunburst",
] as const;
export const QUALITIES = [
	"auto",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
] as const;
export const COMPLEXITIES = ["low", "medium", "high"] as const;
export const DEFAULT_API_SETTINGS = {
	model: API_MODELS[0],
	quality: "auto",
	complexity: "high",
} as const;
