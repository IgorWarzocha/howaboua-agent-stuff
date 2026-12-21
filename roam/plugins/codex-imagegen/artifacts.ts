// Validate every original before creating any Things. GIF previews are model-only.
import { Buffer } from "node:buffer";
import type { JsonValue } from "@earendil-works/pi-roam/v1";
import type {
	ImageContent,
	ImageProcessor,
} from "@earendil-works/pi-roam/v1/worker";
import type { OutputFormat } from "./contract.ts";
import { validatedImageMime } from "./shared/image-validation.ts";

const BASE64_ALPHABET =
	"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export interface ImageResponse {
	data: Array<{ b64_json: string }>;
	background?: string | null;
	quality?: string | null;
	size?: string | null;
	usage?: JsonValue;
}

function decodeBase64Image(value: string): {
	normalized: string;
	bytes: Buffer;
} {
	const normalized = value.trim();
	if (
		normalized.length % 4 !== 0 ||
		!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)
	) {
		throw new Error("image generation returned invalid base64 data");
	}
	const bytes = Buffer.from(normalized, "base64");
	if (!bytes.length)
		throw new Error("image generation returned empty image data");
	return { normalized, bytes };
}

function canonicalBase64(data: string, bytes: Buffer): string {
	const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
	if (!padding) return data;
	const lastSextet = BASE64_ALPHABET.indexOf(
		data.charAt(data.length - padding - 1),
	);
	return lastSextet % (1 << (2 * padding)) === 0
		? data
		: bytes.toString("base64");
}

export async function saveGeneratedImages(
	response: ImageResponse,
	format: OutputFormat,
	imagesProcessor: ImageProcessor,
	includeImages: boolean,
	make: (data: string) => Promise<string>,
) {
	const mime = format === "svg" ? "image/svg+xml" : `image/${format}`;
	const decoded = response.data.map((item) => {
		const { normalized, bytes } = decodeBase64Image(item.b64_json);
		const actual =
			validatedImageMime(bytes) ??
			(/^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg(?:\s|>)/.test(
				bytes.toString("utf8"),
			)
				? "image/svg+xml"
				: undefined);
		if (actual !== mime) {
			throw new Error(
				`Expected ${format.toUpperCase()} output, got another format. Nothing saved.`,
			);
		}
		return { normalized, bytes };
	});
	if (!decoded.length)
		throw new Error("image generation returned no image data");

	const ids: string[] = [];
	const content: ImageContent[] = [];
	for (const { normalized, bytes } of decoded) {
		const data = canonicalBase64(normalized, bytes);
		ids.push(await make(data));
		if (!includeImages || format === "svg") continue;
		if (format !== "gif") {
			content.push({ type: "image", mimeType: mime, data });
			continue;
		}
		const frame = await imagesProcessor
			.prepare(bytes, mime, {
				maxWidth: 2000,
				maxHeight: 2000,
				maxBytes: 4.5 * 1024 * 1024,
			})
			.catch(() => undefined);
		if (frame && frame.mimeType !== mime)
			content.push({
				type: "image",
				mimeType: frame.mimeType,
				data: frame.data,
			});
	}
	return { ids, content };
}
