export interface GeneratedImage {
	bytes: Buffer;
	extension: "jpg" | "png" | "webp";
}

function detectImageExtension(
	bytes: Buffer,
): GeneratedImage["extension"] | undefined {
	if (
		bytes.length >= 5 &&
		bytes[0] === 0xff &&
		bytes[1] === 0xd8 &&
		bytes[2] === 0xff &&
		bytes.at(-2) === 0xff &&
		bytes.at(-1) === 0xd9
	)
		return "jpg";
	if (
		bytes.length >= 8 &&
		bytes[0] === 0x89 &&
		bytes[1] === 0x50 &&
		bytes[2] === 0x4e &&
		bytes[3] === 0x47 &&
		bytes[4] === 0x0d &&
		bytes[5] === 0x0a &&
		bytes[6] === 0x1a &&
		bytes[7] === 0x0a
	)
		return "png";
	if (
		bytes.length >= 12 &&
		bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
		bytes.subarray(8, 12).toString("ascii") === "WEBP"
	)
		return "webp";
	return undefined;
}

// xAI supplies raw base64 image bytes (JPEG by default) in image_generation_call.result.
export function decodeImage(
	result: unknown,
): GeneratedImage | { error: string } {
	const cleaned = typeof result === "string" ? result.replace(/\s+/g, "") : "";
	if (
		!cleaned ||
		cleaned.length % 4 !== 0 ||
		!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)
	)
		return { error: "Grok returned invalid image data." };
	const bytes = Buffer.from(cleaned, "base64");
	const extension = detectImageExtension(bytes);
	if (!extension)
		return { error: "Grok did not return a supported image format." };
	return { bytes, extension };
}
