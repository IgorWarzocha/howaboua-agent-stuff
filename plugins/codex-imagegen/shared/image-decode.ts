import { Buffer } from "node:buffer";
import type { OutputFormat } from "./image-options.ts";
import { validatedImageMime } from "./image-validation.ts";
import type { ImageResponse } from "./response.ts";

const BASE64_ALPHABET =
	"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const FORMAT_MIME: Record<OutputFormat, string> = {
	png: "image/png",
	jpeg: "image/jpeg",
	webp: "image/webp",
	gif: "image/gif",
	svg: "image/svg+xml",
};

function decodeBase64Image(value: string) {
	const data = value.trim();
	if (data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data))
		throw new Error("image generation returned invalid base64 data");
	const bytes = Buffer.from(data, "base64");
	if (bytes.length === 0)
		throw new Error("image generation returned empty image data");
	return { data, bytes };
}

function canonicalBase64(data: string, bytes: Buffer): string {
	// The prior file encoding zeroed unused pad bits even for noncanonical input.
	const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
	if (!padding) return data;
	const lastSextet = BASE64_ALPHABET.indexOf(
		data.charAt(data.length - padding - 1),
	);
	return lastSextet % (1 << (2 * padding)) === 0
		? data
		: bytes.toString("base64");
}

// Validate all originals before either host persists the first image.
export function decodeGeneratedImages(
	response: ImageResponse,
	format: OutputFormat,
) {
	const mime = FORMAT_MIME[format];
	const decoded = response.data.map((item) => {
		const image = decodeBase64Image(item.b64_json);
		const { bytes } = image;
		const actual =
			validatedImageMime(bytes) ??
			(/^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg(?:\s|>)/.test(
				bytes.toString("utf8"),
			)
				? "image/svg+xml"
				: undefined);
		if (actual !== mime)
			throw new Error(
				`Expected ${format.toUpperCase()} output, got another format. Nothing saved.`,
			);
		return { bytes, data: canonicalBase64(image.data, bytes) };
	});
	return { mime, decoded };
}
