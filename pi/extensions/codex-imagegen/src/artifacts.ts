import { randomUUID } from "node:crypto";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { convertToPng } from "@earendil-works/pi-coding-agent";
import type { ImageResponse } from "./shared/response.ts";
import type { OutputFormat } from "./shared/image-options.ts";
import { decodeGeneratedImages } from "./shared/image-decode.ts";
import type { ImageContent, ImagegenOutput } from "./output.js";

const IMAGE_DIRECTORY = ".pi/openai-codex-images";
async function pathExists(path: string): Promise<boolean> {
	try {
		await stat(path);
		return true;
	} catch (error) {
		if (
			error &&
			typeof error === "object" &&
			"code" in error &&
			error.code === "ENOENT"
		)
			return false;
		throw error;
	}
}

async function workspaceRoot(cwd: string): Promise<string> {
	let current = resolve(cwd);
	while (true) {
		if (await pathExists(join(current, ".git"))) return current;
		const parent = resolve(current, "..");
		if (parent === current) return resolve(cwd);
		current = parent;
	}
}

export async function saveGeneratedImages(
	cwd: string,
	response: ImageResponse,
	requestId: string | undefined,
	format: OutputFormat,
	includeImageContent: boolean,
): Promise<{ details: ImagegenOutput; imageContent: ImageContent[] }> {
	const { mime, decoded } = decodeGeneratedImages(response, format);
	const root = await workspaceRoot(cwd);
	const outputDirectory = join(root, IMAGE_DIRECTORY);
	await mkdir(outputDirectory, { recursive: true });
	const latest = join(outputDirectory, "latest." + format);
	const images = [];
	const imageContent: ImageContent[] = [];
	for (const [index, { data, bytes }] of decoded.entries()) {
		const suffix = randomUUID().replaceAll("-", "");
		const name =
			index === 0
				? "ig_" + suffix + "." + format
				: "ig_" + suffix + "_" + (index + 1) + "." + format;
		const path = join(outputDirectory, name);
		await writeFile(path, bytes);
		if (index === 0) await writeFile(latest, bytes);
		let previewPath: string | undefined;
		if (format === "gif") {
			const preview = await convertToPng(data, mime);
			if (preview) {
				previewPath = join(outputDirectory, "ig_" + suffix + ".preview.png");
				await writeFile(previewPath, Buffer.from(preview.data, "base64"));
				if (includeImageContent)
					imageContent.push({
						type: "image",
						data: preview.data,
						mimeType: preview.mimeType,
						detail: "high",
					});
			}
		} else if (includeImageContent && format !== "svg")
			imageContent.push({
				type: "image",
				data,
				mimeType: mime,
				detail: "high",
			});
		images.push({
			path: relative(root, path),
			absolute_path: path,
			latest_path: relative(root, latest),
			latest_absolute_path: latest,
			mime_type: mime,
			...(previewPath ? { preview_absolute_path: previewPath } : {}),
		});
	}
	const first = images[0];
	if (!first) throw new Error("image generation returned no image data");
	const transparentBackground =
		response.background === "transparent"
			? true
			: response.background === "opaque"
				? false
				: undefined;
	return {
		details: {
			path: first.path,
			latest_path: first.latest_path,
			images,
			output_format: format,
			background: response.background,
			transparent_background: transparentBackground,
			quality: response.quality,
			size: response.size,
			imagegen_request_id: requestId,
		},
		imageContent,
	};
}
