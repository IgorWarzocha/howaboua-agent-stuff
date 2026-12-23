import type {
	ImageContent,
	TextContent,
	ToolResultMessage,
} from "@earendil-works/pi-ai";
import {
	AUDIO_PROCESSING_ERROR_PLACEHOLDER,
	UNSUPPORTED_AUDIO_INPUT_PLACEHOLDER,
	isValidInlinePcmFormat,
	orderedToolBlocks,
	toResponsesInputAudioItem,
	toolAudioFromDetails,
	type CodexToolAudioItem,
	type ResponsesInputAudioItem,
} from "@howaboua/pi-codex-wire/audio";
import {
	encryptedToolOutputFromDetails,
	imageDetailForResponses,
	opaqueToolOutputsFromDetails,
	type ImageDetail,
} from "./native-items.ts";

export type InputPart =
	| { type: "input_text"; text: string }
	| { type: "input_image"; detail: ImageDetail; image_url: string }
	| ResponsesInputAudioItem;

type ToolPart =
	| InputPart
	| { type: "encrypted_content"; encrypted_content: string };

// Pi 1.9 has no typed audio block. Accept forward-projected blocks without
// treating unrecognized audio data as an image.
type InputBlock =
	| TextContent
	| ImageContent
	| {
			type: "audio";
			data?: unknown;
			mimeType?: unknown;
			format?: unknown;
	  };

export function sanitizeSurrogates(text: string): string {
	return text.replace(
		/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
		"",
	);
}

type ProjectedImageSource = {
	source: ImageContent;
	mimeType: string;
	data: string;
	imageUrl: string;
};

const projectedImageSources = new WeakMap<object, ProjectedImageSource>();

export function propagateProjectedImageSource(from: object, to: object): void {
	const provenance = projectedImageSources.get(from);
	if (provenance) projectedImageSources.set(to, provenance);
}

export function getProjectedImageSource(
	item: object,
): ProjectedImageSource | undefined {
	return projectedImageSources.get(item);
}

export function projectInputBlock(
	block: InputBlock | CodexToolAudioItem,
	allowAudio: boolean,
): InputPart {
	if (block.type === "text")
		return { type: "input_text", text: sanitizeSurrogates(block.text) };
	if (block.type === "image") {
		const imageUrl = `data:${block.mimeType};base64,${block.data}`;
		const part: InputPart = {
			type: "input_image",
			detail: imageDetailForResponses(block),
			image_url: imageUrl,
		};
		projectedImageSources.set(part, {
			source: block,
			mimeType: block.mimeType,
			data: block.data,
			imageUrl,
		});
		return part;
	}
	if (!allowAudio)
		return { type: "input_text", text: UNSUPPORTED_AUDIO_INPUT_PLACEHOLDER };
	if (block.type === "input_audio") return toResponsesInputAudioItem(block);
	if (typeof block.data !== "string" || typeof block.mimeType !== "string") {
		return { type: "input_text", text: AUDIO_PROCESSING_ERROR_PLACEHOLDER };
	}
	return {
		type: "input_audio",
		audio_url: /^data:/i.test(block.data)
			? block.data
			: `data:${block.mimeType};base64,${block.data}`,
		...(isValidInlinePcmFormat(block.format) ? { format: block.format } : {}),
	};
}

export function projectToolOutput(
	msg: ToolResultMessage,
	custom: boolean,
	allowAudio: boolean,
): ToolPart[] | string {
	const opaque = opaqueToolOutputsFromDetails(msg.details);
	if (opaque.length && custom)
		throw new Error("Protected results require a native tool output");
	const encrypted = opaque.length
		? undefined
		: encryptedToolOutputFromDetails(msg.details);
	const parts: ToolPart[] = [];
	if (encrypted) {
		const hint = (
			msg.details as
				| { codexHistoryNotes?: { attachment_hint?: unknown } }
				| undefined
		)?.codexHistoryNotes?.attachment_hint;
		if (typeof hint === "string")
			parts.push({ type: "input_text", text: sanitizeSurrogates(hint) });
		parts.push({ type: "encrypted_content", encrypted_content: encrypted });
	}

	const content: readonly InputBlock[] = msg.content;
	const clips = toolAudioFromDetails(msg.details);
	const hasAudio =
		clips.length > 0 || content.some((block) => block.type === "audio");
	if (hasAudio) {
		for (const block of orderedToolBlocks(content, clips)) {
			if (encrypted && block.type === "text") continue;
			parts.push(projectInputBlock(block, allowAudio));
		}
	} else if (!encrypted) {
		// Preserve the existing Pi text-then-images wire prefix for non-audio turns.
		const text = msg.content
			.filter((block) => block.type === "text")
			.map((block) => block.text)
			.join("\n");
		if (
			!opaque.length &&
			!msg.content.some((block) => block.type === "image")
		) {
			return sanitizeSurrogates(text || "(see attached image)");
		}
		if (text)
			parts.push({ type: "input_text", text: sanitizeSurrogates(text) });
	}
	for (const item of opaque) {
		parts.push(
			{
				type: "input_text",
				text: `Result ${item.resultId} (${item.name})`,
			},
			{ type: "encrypted_content", encrypted_content: item.encryptedOutput },
		);
	}
	if (!hasAudio) {
		for (const block of content) {
			if (block.type === "image")
				parts.push(projectInputBlock(block, allowAudio));
		}
	}
	return parts;
}
