import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import {
	convertToPng,
	detectSupportedImageMimeTypeFromFile,
	resizeImage,
} from "@earendil-works/pi-coding-agent";
import type { ViewImageContent } from "./output.ts";

const ANY_SIZE = {
	maxWidth: Number.POSITIVE_INFINITY,
	maxHeight: Number.POSITIVE_INFINITY,
	maxBytes: Number.POSITIVE_INFINITY,
};

/**
 * Reads an image at its original size. It’s decoded first: a provider rejects
 * a broken one, and with it every later request of the conversation.
 */
export async function readImageFile(
	path: string,
	cwd: string,
	signal: AbortSignal | undefined,
): Promise<ViewImageContent> {
	const file = resolve(cwd, path);
	const info = await stat(file).catch(() => undefined);
	if (!info) throw new Error(`view_image found no file at ${file}`);
	if (!info.isFile()) throw new Error(`${file} is not a file`);
	const mimeType = await detectSupportedImageMimeTypeFromFile(file);
	if (!mimeType)
		throw new Error(
			"view_image expected a PNG, JPEG, WebP, GIF or BMP image. Use exec_command for text files",
		);
	const bytes = await readFile(file, { signal });
	const image = ["image/png", "image/jpeg", "image/webp"].includes(mimeType)
		? await resizeImage(bytes, mimeType, ANY_SIZE)
		: await convertToPng(bytes.toString("base64"), mimeType);
	signal?.throwIfAborted();
	if (!image) throw new Error(`view_image could not decode ${file}`);
	return {
		type: "image",
		data: image.data,
		mimeType: image.mimeType,
		detail: "original",
	};
}
