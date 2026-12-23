import type {
	ImageContent,
	ImageProcessor,
} from "@earendil-works/pi-roam/v1/worker";
import type { OutputFormat } from "../shared/image-options.ts";
import type { ImageResponse } from "../shared/response.ts";
import { decodeGeneratedImages } from "../shared/image-decode.ts";

export async function saveGeneratedImages(
	response: ImageResponse,
	format: OutputFormat,
	imagesProcessor: ImageProcessor,
	includeImages: boolean,
	make: (data: string) => Promise<string>,
) {
	const { mime, decoded } = decodeGeneratedImages(response, format);
	const ids: string[] = [];
	const content: ImageContent[] = [];
	for (const { data, bytes } of decoded) {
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
