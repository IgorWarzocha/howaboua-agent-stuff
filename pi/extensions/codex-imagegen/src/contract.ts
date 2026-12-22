import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	arr,
	bool,
	int,
	nul,
	obj,
	oneOf,
	opt,
	str,
	union,
} from "@earendil-works/pi-schema";
import type { CodexToolProvider } from "./codex-runtime/types.js";
import { MAX_EDIT_IMAGES, OUTPUT_FORMATS } from "./shared/image-options.js";
import { imagegenFields } from "./shared/tool-copy.js";

export { IMAGE_MODEL, MAX_EDIT_IMAGES } from "./shared/image-options.js";

export const IMAGE_GENERATION_TOOL_NAME = "imagegen";
const SELECTOR_GUIDANCE =
	"Stateless. Generate: omit selectors. Edit: local paths or recent image count, not both";
export const IMAGE_GENERATION_UNSUPPORTED_MESSAGE =
	"imagegen requires an image-capable OpenAI Codex-compatible Responses provider";
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

const IMAGE_GENERATION_PROPERTIES = {
	prompt: str({
		description: imagegenFields.prompt,
	}),
	output_format: opt({
		...oneOf(OUTPUT_FORMATS, {
			description: imagegenFields.output_format,
		}),
		type: "string",
	}),
	size: opt(
		str({
			description: imagegenFields.size,
		}),
	),
	gif: opt(
		obj(
			{
				frame_count: opt(int({ minimum: 2, maximum: 64 })),
				frame_duration_ms: opt(
					int({ minimum: 20, maximum: 2000, multipleOf: 10 }),
				),
			},
			{
				open: false,
				description: imagegenFields.gif,
			},
		),
	),
	transparent_background: opt(
		bool({
			description: imagegenFields.transparent_background,
		}),
	),
	referenced_image_paths: opt(
		union([
			arr(str(), {
				description: imagegenFields.referenced_image_paths,
				maxItems: MAX_EDIT_IMAGES,
			}),
			nul(),
		]),
	),
	num_last_images_to_include: opt(
		union([
			int({
				description: imagegenFields.num_last_images_to_include,
				minimum: 1,
				maximum: MAX_EDIT_IMAGES,
			}),
			nul(),
		]),
	),
};

const IMAGE_GENERATION_PARAMETERS = obj(IMAGE_GENERATION_PROPERTIES, {
	description: SELECTOR_GUIDANCE,
});
const CODEX_IMAGE_GENERATION_PARAMETERS = obj(
	{
		prompt: IMAGE_GENERATION_PROPERTIES.prompt,
		transparent_background: IMAGE_GENERATION_PROPERTIES.transparent_background,
		referenced_image_paths: IMAGE_GENERATION_PROPERTIES.referenced_image_paths,
		num_last_images_to_include:
			IMAGE_GENERATION_PROPERTIES.num_last_images_to_include,
	},
	{ description: `${SELECTOR_GUIDANCE}. PNG only. Include size in prompt` },
);

export function imageGenerationParameters(access: "codex" | "openai") {
	return access === "openai"
		? IMAGE_GENERATION_PARAMETERS
		: CODEX_IMAGE_GENERATION_PARAMETERS;
}

export interface ImagegenArgs {
	prompt: string;
	output_format?: OutputFormat;
	size?: string;
	gif?: { frame_count?: number; frame_duration_ms?: number };
	transparent_background?: boolean;
	referenced_image_paths?: string[] | null;
	num_last_images_to_include?: number | null;
}

export interface ImageResponse {
	data: Array<{ b64_json: string }>;
	background?: string | null;
	quality?: string | null;
	size?: string | null;
}

export type CodexToolProviderResolver = (
	ctx: ExtensionContext,
) => Promise<CodexToolProvider | undefined>;

export interface ImageGenerationToolOptions {
	allowConfiguredProvider?: (model: ExtensionContext["model"]) => boolean;
	resolveProvider?: CodexToolProviderResolver;
	allowCodexProviderFallback?: boolean;
	customRendering?: boolean;
	promptSnippet?: boolean;
}

export function supportsImageInputs(model: ExtensionContext["model"]): boolean {
	return !Array.isArray(model?.input) || model.input.includes("image");
}

function supportsNativeImageGeneration(
	model: ExtensionContext["model"],
): boolean {
	const api = (model?.api ?? "").trim().toLowerCase();
	return (
		supportsImageInputs(model) &&
		api.includes("responses") &&
		((model?.provider ?? "").trim().toLowerCase() === "openai-codex" ||
			api === "openai-codex-responses")
	);
}

export function supportsExecutableImageGeneration(
	model: ExtensionContext["model"],
	options: ImageGenerationToolOptions,
): boolean {
	return (
		supportsNativeImageGeneration(model) ||
		Boolean(options.allowConfiguredProvider?.(model)) ||
		options.allowCodexProviderFallback === true
	);
}
