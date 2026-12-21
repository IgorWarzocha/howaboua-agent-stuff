/** A cell displays this with generatedImage, or prints the text when there is no preview. */
export function imagegenPreview(
	image: { data?: string; mimeType?: string; detail?: string } | undefined,
	outputHint: string,
) {
	if (!image || typeof image.data !== "string" || !image.mimeType)
		return outputHint || "(no output)";
	return {
		image_url: "data:" + image.mimeType + ";base64," + image.data,
		detail: image.detail ?? "high",
		...(outputHint ? { output_hint: outputHint } : {}),
	};
}
