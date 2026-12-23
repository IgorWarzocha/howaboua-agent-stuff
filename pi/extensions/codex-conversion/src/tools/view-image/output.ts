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
