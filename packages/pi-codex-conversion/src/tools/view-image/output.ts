export type ViewImageContent = {
	type: "image";
	data: string;
	mimeType: string;
	detail: "high" | "original";
};

export function imageContentsFromViewImageDetails(
	details: unknown,
): ViewImageContent[] {
	if (!details || typeof details !== "object") return [];
	const description = (details as { viewImageDescription?: unknown })
		.viewImageDescription;
	if (!description || typeof description !== "object") return [];
	const image = (description as { image?: unknown }).image;
	return isViewImageContent(image) ? [image] : [];
}

export function imageContentFromViewImageOutput(
	output: string,
): ViewImageContent | undefined {
	return imageContentsFromViewImageOutput(output)[0];
}

function imageContentsFromViewImageOutput(output: string): ViewImageContent[] {
	const trimmed = output.trim();
	if (!trimmed) return [];
	const whole = imageContentFromJson(trimmed);
	if (whole) return [whole];
	return trimmed.split(/\r?\n/).flatMap((line) => {
		const image = imageContentFromJson(line.trim());
		return image ? [image] : [];
	});
}

function imageContentFromJson(json: string): ViewImageContent | undefined {
	let parsed: unknown;
	try {
		parsed = JSON.parse(json);
	} catch {
		return undefined;
	}
	if (!parsed || typeof parsed !== "object") return undefined;
	const imageUrl = (parsed as Record<string, unknown>)["image_url"];
	const detail = (parsed as Record<string, unknown>)["detail"];
	if (
		typeof imageUrl !== "string" ||
		(detail !== "high" && detail !== "original")
	)
		return undefined;
	const parsedDataUrl = parseBase64DataUrl(imageUrl);
	return parsedDataUrl
		? {
				type: "image",
				mimeType: parsedDataUrl.mimeType,
				data: parsedDataUrl.data,
				detail,
			}
		: undefined;
}

const DATA_URL_PREFIX = "data:";
const BASE64_SEPARATOR = ";base64,";

function parseBase64DataUrl(
	imageUrl: string,
): { mimeType: string; data: string } | undefined {
	if (!imageUrl.startsWith(DATA_URL_PREFIX)) return undefined;
	const separatorIndex = imageUrl.indexOf(
		BASE64_SEPARATOR,
		DATA_URL_PREFIX.length,
	);
	if (separatorIndex <= DATA_URL_PREFIX.length) return undefined;
	const mimeType = imageUrl.slice(DATA_URL_PREFIX.length, separatorIndex);
	if (mimeType.includes(";") || mimeType.includes(",")) return undefined;
	const data = imageUrl.slice(separatorIndex + BASE64_SEPARATOR.length);
	if (data.length === 0) return undefined;
	return { mimeType, data };
}

function isViewImageContent(value: unknown): value is ViewImageContent {
	return Boolean(
		value &&
		typeof value === "object" &&
		(value as { type?: unknown }).type === "image" &&
		typeof (value as { data?: unknown }).data === "string" &&
		typeof (value as { mimeType?: unknown }).mimeType === "string" &&
		((value as { detail?: unknown }).detail === "high" ||
			(value as { detail?: unknown }).detail === "original"),
	);
}
