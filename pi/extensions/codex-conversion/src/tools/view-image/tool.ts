import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { obj, str } from "@earendil-works/pi-schema";
import { Text } from "@earendil-works/pi-tui";
import { readImageFile } from "./image-file.ts";
import { imageContentsFromViewImageDetails } from "./output.ts";
import { renderTextWithImages } from "../../ui/tool-rendering/media.ts";
import { renderCodexToolCell } from "../../ui/tool-rendering/codex-tool-cell.ts";
import { supportsViewImageInputs } from "../../adapter/prompt/model-support.ts";
import type { DescribeImage } from "./description.ts";

const VIEW_IMAGE_UNSUPPORTED_MESSAGE =
	"view_image is not allowed because you do not support image inputs";
interface ViewImageParams {
	path: string;
}

interface CreateViewImageToolOptions {
	describeForTextModels?: DescribeImage | undefined;
	customRendering?: boolean | undefined;
	promptSnippet?: boolean | undefined;
}

const VIEW_IMAGE_PARAMETERS = obj({ path: str() }, { open: true });

type ViewImageParameters = typeof VIEW_IMAGE_PARAMETERS;

export function parseViewImageParams(params: unknown): ViewImageParams {
	if (
		!params ||
		typeof params !== "object" ||
		!("path" in params) ||
		typeof params.path !== "string"
	) {
		throw new Error("view_image requires a string 'path' parameter");
	}
	if ("detail" in params) {
		const rawDetail = params.detail;
		if (
			rawDetail !== null &&
			rawDetail !== undefined &&
			typeof rawDetail !== "string"
		) {
			throw new Error("view_image.detail must be a string when provided");
		}
		if (typeof rawDetail === "string" && rawDetail !== "original") {
			throw new Error(
				`view_image.detail only supports \`original\`, got \`${rawDetail}\``,
			);
		}
	}
	return {
		path: params.path.startsWith("@") ? params.path.slice(1) : params.path,
	};
}

function prepareViewImageArguments(args: unknown): Record<string, unknown> {
	if (!args || typeof args !== "object") {
		return args as Record<string, unknown>;
	}

	const record = args as Record<string, unknown>;
	const prepared: Record<string, unknown> = { ...record };
	if (!("path" in prepared)) {
		if ("file_path" in prepared) {
			prepared["path"] = prepared["file_path"]!;
		} else if ("image_path" in prepared) {
			prepared["path"] = prepared["image_path"]!;
		}
	}
	return prepared;
}

export function createViewImageTool(
	options: CreateViewImageToolOptions = {},
): ToolDefinition<ViewImageParameters> {
	return {
		name: "view_image",
		label: "view_image",
		description: "Inspect a local image",
		...(options.promptSnippet === false
			? {}
			: { promptSnippet: "Inspect a local image" }),
		parameters: VIEW_IMAGE_PARAMETERS,
		prepareArguments: prepareViewImageArguments,
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			const typedParams = parseViewImageParams(params);
			if (!supportsViewImageInputs(ctx.model)) {
				const describe = options.describeForTextModels;
				if (!describe) throw new Error(VIEW_IMAGE_UNSUPPORTED_MESSAGE);
				const image = await readImageFile(typedParams.path, ctx.cwd, signal);
				const result = await describe(image, ctx, signal);
				if ("error" in result)
					return {
						content: [{ type: "text", text: result.error }],
						details: {},
						isError: true,
						usage: result.usage,
					};
				const { description, usage } = result;
				return {
					content: [{ type: "text", text: description }],
					usage,
					details: {
						viewImageDescription: {
							image,
							path: typedParams.path,
							description,
						},
					},
				};
			}
			const image = await readImageFile(typedParams.path, ctx.cwd, signal);
			return { content: [image], details: { viewImage: true } };
		},
		...(options.customRendering === false
			? {}
			: {
					renderCall(args, theme) {
						const path =
							args &&
							typeof args === "object" &&
							"path" in args &&
							typeof args.path === "string"
								? args.path
								: undefined;
						return renderCodexToolCell("Viewed Image", path, theme);
					},
					renderResult(result, { isPartial }, theme, context) {
						if (isPartial) {
							return new Text(theme.fg("warning", "Loading image..."), 0, 0);
						}
						const textBlock = result.content.find(
							(item) => item.type === "text",
						);
						const text = theme.fg(
							"dim",
							textBlock?.type === "text" ? textBlock.text : "",
						);
						// Pi owns result-content images. Only text-model previews live exclusively in details.
						const previews = result.content.some(
							(item) => item.type === "image",
						)
							? []
							: imageContentsFromViewImageDetails(result.details);
						return renderTextWithImages(text, previews, theme, {
							showImages: context.showImages,
							lastComponent: context.lastComponent,
						});
					},
				}),
	};
}
