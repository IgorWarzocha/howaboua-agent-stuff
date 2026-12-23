import {
	type ImagegenOutput,
	imageContentsFromImagegenOutput,
} from "./output.js";
import { imagegenPreview } from "./shared/preview.js";

interface ResultContent {
	type: string;
	text?: string;
	data?: string;
	mimeType?: string;
	detail?: string;
}

function resultText(content: ResultContent[]): string {
	return content
		.filter(
			(item): item is ResultContent & { text: string } =>
				item.type === "text" && typeof item.text === "string",
		)
		.map((item) => item.text)
		.join("\n");
}

export function imagegenCodeModeResult(result: {
	content: ResultContent[];
	details?: unknown;
}): unknown {
	let image = result.content.find(
		(item) =>
			item.type === "image" &&
			typeof item.data === "string" &&
			typeof item.mimeType === "string",
	);
	if (
		!image &&
		result.details &&
		typeof result.details === "object" &&
		"path" in result.details &&
		typeof result.details.path === "string"
	)
		image = imageContentsFromImagegenOutput(
			result.details as ImagegenOutput,
		)[0];
	return imagegenPreview(image, resultText(result.content));
}
