// Request construction and edit target validation in the conversation environment.

import { Buffer } from "node:buffer";
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import type {
	ImagegenApiModel,
	ImagegenComplexity,
	ImagegenQuality,
	OutputFormat,
} from "./contract.ts";
import { validatedImageMime } from "./shared/image-validation.ts";

import { IMAGE_MODEL, MAX_EDIT_IMAGES } from "./shared/image-options.ts";
const MAX_IMAGE_BYTES = 1024 * 1024 * 1024;
const MAX_OPENAI_EDIT_DATA_URL_LENGTH = 20 * 1024 * 1024;

export interface ImagegenArgs {
	prompt: string;
	output_format?: OutputFormat;
	size?: string;
	gif?: { frame_count?: number; frame_duration_ms?: number };
	transparent_background?: boolean;
	referenced_image_paths?: string[] | null;
	num_last_images_to_include?: number | null;
}

export interface ImagegenApiSettings {
	model: ImagegenApiModel;
	quality: ImagegenQuality;
	complexity: ImagegenComplexity;
}

interface ImageRequestBody extends Record<string, unknown> {
	prompt: string;
	model: string;
	background: string;
	quality: string;
	size: string;
}

export type ImageRequest =
	| { operation: "generations"; body: ImageRequestBody; format: OutputFormat }
	| {
			operation: "edits";
			body: ImageRequestBody & { images: Array<{ image_url: string }> };
			format: OutputFormat;
	  };

function unwrap<T, E>(
	result: { ok: true; value: T } | { ok: false; error: E },
): T {
	if (!result.ok) throw result.error;
	return result.value;
}

async function localImageDataUrl(
	value: string,
	env: ExecutionEnv,
	context: Context,
): Promise<string> {
	const path = unwrap(
		await env.canonicalPath(
			unwrap(await env.absolutePath(value, context)),
			context,
		),
	);
	const info = unwrap(await env.fileInfo(path, context));
	if (info.kind !== "file")
		throw new Error(`edit image is not a file: ${value}`);
	if (info.size > MAX_IMAGE_BYTES)
		throw new Error(`edit image exceeds ${MAX_IMAGE_BYTES} bytes: ${value}`);
	const bytes = unwrap(await env.readBinaryFile(path, context));
	const mime = validatedImageMime(bytes);
	if (!mime)
		throw new Error(`edit image must be PNG, JPEG, GIF, or WebP: ${value}`);
	return `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
}

function recentImageDataUrl(value: string): string {
	const separator = value.indexOf(",");
	const metadata = separator >= 0 ? value.slice(0, separator) : "";
	const data = separator >= 0 ? value.slice(separator + 1) : "";
	if (
		!metadata.startsWith("data:image/") ||
		!metadata.endsWith(";base64") ||
		!data
	) {
		throw new Error("recent conversation image is not a base64 image data URL");
	}
	return value;
}

function validateImageSize(size: string, format: OutputFormat): void {
	if (size === "auto") return;
	if (!/^[1-9][0-9]*x[1-9][0-9]*$/.test(size)) {
		throw new Error("Image size must be auto or WIDTHxHEIGHT.");
	}
	const [width, height] = size.split("x").map(Number);
	if (
		!width ||
		!height ||
		width % 16 !== 0 ||
		height % 16 !== 0 ||
		Math.max(width, height) > 3840 ||
		Math.max(width / height, height / width) > 3
	) {
		throw new Error(
			"Image dimensions: multiples of 16, max 3840 per edge, aspect ratio 1:3 to 3:1.",
		);
	}
	if (
		format !== "gif" &&
		(width * height < 655360 || width * height > 8294400)
	) {
		throw new Error(
			"Still images require 655360 to 8294400 pixels. Use auto or resize within that range.",
		);
	}
}

export async function buildCodexImageRequest(
	args: ImagegenArgs,
	recentImages: string[] | undefined,
	env: ExecutionEnv,
	context: Context,
	model = IMAGE_MODEL,
): Promise<ImageRequest> {
	const paths = args.referenced_image_paths ?? [];
	const background =
		args.transparent_background === true ? "transparent" : "opaque";
	if (paths.length > MAX_EDIT_IMAGES) {
		throw new Error(
			`referenced_image_paths must contain at most ${MAX_EDIT_IMAGES} paths`,
		);
	}
	if (paths.length > 0 && args.num_last_images_to_include != null) {
		throw new Error(
			"provide only one of referenced_image_paths or num_last_images_to_include",
		);
	}
	if (paths.length === 0 && !recentImages?.length) {
		return {
			operation: "generations",
			format: "png",
			body: {
				prompt: args.prompt,
				model,
				background,
				quality: "auto",
				size: "auto",
			},
		};
	}
	const images =
		paths.length > 0
			? await Promise.all(
					paths.map(async (path) => ({
						image_url: await localImageDataUrl(path, env, context),
					})),
				)
			: (recentImages ?? []).map((image) => ({
					image_url: recentImageDataUrl(image),
				}));
	return {
		operation: "edits",
		format: "png",
		body: {
			images,
			prompt: args.prompt,
			model,
			background,
			quality: "auto",
			size: "auto",
		},
	};
}

export async function buildOpenAIImageRequest(
	args: ImagegenArgs,
	recentImages: string[] | undefined,
	env: ExecutionEnv,
	context: Context,
	settings: ImagegenApiSettings,
): Promise<ImageRequest> {
	const format: OutputFormat = args.output_format ?? (args.gif ? "gif" : "png");
	if (args.gif && format !== "gif") {
		throw new Error("gif controls require GIF output_format.");
	}
	const background =
		args.transparent_background === true ? "transparent" : "opaque";
	if (background === "transparent" && format !== "png" && format !== "webp") {
		throw new Error(
			"Use PNG or WebP for transparency, or choose an opaque background.",
		);
	}
	validateImageSize(args.size ?? "auto", format);
	const editing = Boolean(
		args.referenced_image_paths?.length || recentImages?.length,
	);
	if (editing && (format === "gif" || format === "svg")) {
		throw new Error(
			`OpenAI API ${format.toUpperCase()} output supports generation only. Use PNG, JPEG or WebP for edits.`,
		);
	}
	const request = await buildCodexImageRequest(
		args,
		recentImages,
		env,
		context,
		settings.model,
	);
	if (request.operation === "edits") {
		for (const item of request.body.images) {
			if (!/^data:image\/(png|jpeg|webp);base64,/.test(item.image_url)) {
				throw new Error(
					"OpenAI API edits require PNG, JPEG or WebP inputs. Convert GIFs first.",
				);
			}
			if (item.image_url.length > MAX_OPENAI_EDIT_DATA_URL_LENGTH) {
				throw new Error(
					"OpenAI API edit image is too large. Resize or compress it and retry.",
				);
			}
		}
	}
	Object.assign(request.body, {
		background,
		quality: settings.quality,
		complexity: settings.complexity,
		size: args.size ?? "auto",
		n: 1,
		output_format: format,
	});
	if (format === "gif" && args.gif) Object.assign(request.body, args.gif);
	return { ...request, format };
}
