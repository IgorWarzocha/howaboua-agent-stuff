import { type Message, StickerFormatType } from "discord.js";
import { sanitizeDiscordLabel } from "../sanitize.ts";
import type { DiscordAttachmentCandidate } from "./attachments.ts";

/** A sticker reads as its name. Its picture comes along like any other image. */
export function stickerText({ stickers }: Pick<Message, "stickers">): string {
	return [...stickers.values()]
		.map((sticker) => `[Sticker: ${sanitizeDiscordLabel(sticker.name)}]`)
		.join(" ");
}

export function stickerPictures({
	stickers,
}: Pick<Message, "stickers">): DiscordAttachmentCandidate[] {
	return [...stickers.values()].flatMap((sticker) => {
		// These are animation data, not a picture.
		if (sticker.format === StickerFormatType.Lottie) return [];
		const gif = sticker.format === StickerFormatType.GIF;
		return [
			{
				url: sticker.url,
				name: `${sanitizeDiscordLabel(sticker.name)}.${gif ? "gif" : "png"}`,
				contentType: gif ? "image/gif" : "image/png",
				size: 0,
			},
		];
	});
}
