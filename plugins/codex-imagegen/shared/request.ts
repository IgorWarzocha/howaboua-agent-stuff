import { Buffer } from "node:buffer";
import { validatedImageMime } from "./image-validation.ts";
import { recentConversationImageUrls } from "./history.ts";
import {
	MAX_EDIT_IMAGES,
	type OutputFormat,
	type API_MODELS,
	type QUALITIES,
	type COMPLEXITIES,
} from "./image-options.ts";

export const MAX_IMAGE_BYTES = 1024 * 1024 * 1024;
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

type ImageRoute =
	| { access: "codex"; model: string }
	| {
			access: "openai";
			model: (typeof API_MODELS)[number];
			quality: (typeof QUALITIES)[number];
			complexity: (typeof COMPLEXITIES)[number];
	  };

interface ImageSources {
	readLocal: (path: string) => Promise<Uint8Array>;
	history: () => readonly object[] | Promise<readonly object[]>;
	selected?: () => Promise<string[]>;
}

function editImageDataUrl(value: string): string {
	const separator = value.indexOf(",");
	const metadata = separator >= 0 ? value.slice(0, separator) : "";
	const data = separator >= 0 ? value.slice(separator + 1) : "";
	if (
		!metadata.startsWith("data:image/") ||
		!metadata.endsWith(";base64") ||
		!data
	) {
		throw new Error("edit input is not a base64 image data URL");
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

async function editInputs(args: ImagegenArgs, sources: ImageSources) {
	const paths = args.referenced_image_paths ?? [];
	const count = args.num_last_images_to_include;
	if (paths.length > MAX_EDIT_IMAGES)
		throw new Error(
			"referenced_image_paths must contain at most " +
				MAX_EDIT_IMAGES +
				" paths",
		);
	if (sources.selected) {
		if (paths.length || count != null)
			throw new Error("Choose one image source.");
		const urls = await sources.selected();
		if (!urls.length || urls.length > MAX_EDIT_IMAGES)
			throw new Error("Select between 1 and " + MAX_EDIT_IMAGES + " images.");
		return urls.map(editImageDataUrl);
	}
	if (count != null) {
		if (paths.length)
			throw new Error(
				"provide only one of referenced_image_paths or num_last_images_to_include",
			);
		if (!Number.isInteger(count) || count < 1 || count > MAX_EDIT_IMAGES)
			throw new Error(
				"num_last_images_to_include must be between 1 and " + MAX_EDIT_IMAGES,
			);
		const images = recentConversationImageUrls(await sources.history(), count);
		if (images.length !== count)
			throw new Error(
				"Recent conversation images: " +
					images.length +
					" available, " +
					count +
					" requested",
			);
		return images.map(editImageDataUrl);
	}
	return Promise.all(
		paths.map(async (path) => {
			const bytes = await sources.readLocal(path);
			if (bytes.byteLength > MAX_IMAGE_BYTES)
				throw new Error(
					"edit image exceeds " + MAX_IMAGE_BYTES + " bytes: " + path,
				);
			const mime = validatedImageMime(bytes);
			if (!mime)
				throw new Error("edit image must be PNG, JPEG, GIF, or WebP: " + path);
			return (
				"data:" +
				mime +
				";base64," +
				Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
					"base64",
				)
			);
		}),
	);
}

export async function buildImageRequest(
	args: ImagegenArgs,
	route: ImageRoute,
	sources: ImageSources,
) {
	if (!args.prompt.trim())
		throw new Error("imagegen requires a non-empty prompt.");
	const format = args.output_format ?? (args.gif ? "gif" : "png");
	const background =
		args.transparent_background === true ? "transparent" : "opaque";
	const size = args.size ?? "auto";
	const body = {
		prompt: args.prompt,
		model: route.model,
		background,
		quality: route.access === "openai" ? route.quality : "auto",
		size,
		...(route.access === "openai"
			? { complexity: route.complexity, n: 1, output_format: format }
			: {}),
		...(args.gif?.frame_duration_ms !== undefined
			? { frame_duration_ms: args.gif.frame_duration_ms }
			: {}),
		...(args.gif?.frame_count !== undefined
			? { frame_count: args.gif.frame_count }
			: {}),
	};
	if (route.access === "codex") {
		if (args.gif || args.size !== undefined || format !== "png")
			throw new Error(
				"These output controls require OpenAI API access. With Codex, put size and aspect ratio in the prompt.",
			);
	} else {
		if (args.gif && format !== "gif")
			throw new Error("gif controls require GIF output_format.");
		if (
			args.gif?.frame_duration_ms !== undefined &&
			args.gif.frame_duration_ms % 10 !== 0
		)
			throw new Error("gif.frame_duration_ms must be a multiple of 10.");
		if (background === "transparent" && format !== "png" && format !== "webp")
			throw new Error(
				"Use PNG or WebP for transparency, or choose an opaque background.",
			);
		validateImageSize(size, format);
		if (
			(args.referenced_image_paths?.length ||
				args.num_last_images_to_include != null ||
				sources.selected) &&
			(format === "gif" || format === "svg")
		)
			throw new Error(
				"OpenAI API " +
					format.toUpperCase() +
					" output supports generation only. Use PNG, JPEG or WebP for edits.",
			);
	}
	const inputs = await editInputs(args, sources);
	if (!inputs.length)
		return { operation: "generations", format, body } as const;
	if (route.access === "openai") {
		for (const url of inputs) {
			if (!/^data:image\/(png|jpeg|webp);base64,/.test(url)) {
				throw new Error(
					"OpenAI API edits require PNG, JPEG or WebP inputs. Convert GIFs first.",
				);
			}
			if (url.length > MAX_OPENAI_EDIT_DATA_URL_LENGTH) {
				throw new Error(
					"OpenAI API edit image is too large. Resize or compress it and retry.",
				);
			}
		}
	}
	return {
		operation: "edits",
		format,
		body: { ...body, images: inputs.map((image_url) => ({ image_url })) },
	} as const;
}
