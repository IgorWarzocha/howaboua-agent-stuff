import type { ToolResultMessage } from "@earendil-works/pi-ai";

export const imageBlockedText = "Image reading is disabled.";

export type NativeMedia = {
	type: "image" | "audio" | "video";
	mime_type: string;
	data: string;
};

export type ResolveMedia = (
	message: ToolResultMessage,
	seen: Set<string>,
) => (NativeMedia | { type: "text"; text: string })[];
