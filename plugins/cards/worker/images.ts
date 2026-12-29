import { inputMentions } from "@earendil-works/pi-roam/v1/harness";
import type { ConversationId, Tx } from "@earendil-works/pi-roam/v1/worker";
import {
	type CardData,
	type CardImage,
	IMAGE_TYPES,
	MAX_IMAGE_BYTES,
	MAX_IMAGES,
	MAX_TOTAL_BYTES,
} from "../plugin.ts";

type Candidate = { image: CardImage; role: string; bytes: number };

/** Only the current conversation's recent feed. Never look up an ID supplied by a card. */
async function recentImages(tx: Tx, conversationId: ConversationId) {
	const found: Candidate[] = [];
	const page = await tx.scanEntries({ conversationId }, 32);
	for (const entry of page.items) {
		// The feed hides mention expansions at the end of the first message.
		const hidden = inputMentions(entry).reduce(
			(n, mention) => n + mention.blocks,
			0,
		);
		for (const [message, { content, role }] of (entry.model ?? []).entries()) {
			if (typeof content === "string") continue;
			const end = content.length - (message === 0 ? hidden : 0);
			for (let part = 0; part < end; part++) {
				const block = content[part];
				if (block?.type !== "image" || !IMAGE_TYPES.has(block.mimeType))
					continue;
				const padding = block.data.endsWith("==")
					? 2
					: block.data.endsWith("=")
						? 1
						: 0;
				const bytes = Math.floor((block.data.length * 3) / 4) - padding;
				if (bytes <= 0 || bytes > MAX_IMAGE_BYTES) continue;
				found.push({
					image: {
						alias: ["img", entry.id, message, part].join(":"),
						ref: { kind: "entry", entry: entry.id, message, part },
						mimeType: block.mimeType,
					},
					role,
					bytes,
				});
				if (found.length === MAX_IMAGES) return found;
			}
		}
		if (entry.head) break;
	}
	return found;
}

export async function imageGuide(tx: Tx, conversationId: ConversationId) {
	const recent = await recentImages(tx, conversationId);
	if (!recent.length) return "No recent chat images available.";
	return [
		"Recent images (newest entries first, original order within each):",
		...recent.map(({ image, role, bytes }) =>
			[
				image.alias,
				role,
				image.mimeType,
				Math.ceil(bytes / 1024) + " KiB",
			].join(" "),
		),
	].join("\n");
}

export async function cardData(
	tx: Tx,
	conversationId: ConversationId,
	card: string,
): Promise<CardData> {
	// Aliases can live in lists or state, not just literal Image arguments.
	const aliases = new Set<string>();
	let inline = false;
	const code = card.replace(/"(?:\\.|[^"\\])*"/g, (literal) => {
		if (literal.startsWith('"img:')) aliases.add(literal.slice(1, -1));
		else if (/^"\s*data:/i.test(literal)) inline = true;
		return '""';
	});
	if (!/\bImage\s*\(/.test(code) || (inline && !aliases.size)) return { card };
	const recent = await recentImages(tx, conversationId);
	const selected = recent.filter(({ image }) => aliases.has(image.alias));
	if (!selected.length || selected.length !== aliases.size)
		throw new Error(
			'Not shown. Refresh chat image aliases with {parts:["Image"]}.',
		);
	if (selected.reduce((sum, item) => sum + item.bytes, 0) > MAX_TOTAL_BYTES)
		throw new Error("Not shown. Choose fewer images (32 MiB total).");
	return { card, images: selected.map(({ image }) => image) };
}
