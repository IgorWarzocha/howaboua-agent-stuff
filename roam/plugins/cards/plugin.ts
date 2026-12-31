import { type contribute, plugin } from "@earendil-works/pi-roam/v1";
import type { ImageRef } from "@earendil-works/pi-roam/v1/sessions";
import type { CardEntity } from "./entities.ts";
import type { SharedChoice, SharedNumber } from "./shared-state.ts";

export const cardsPlugin = plugin("howaboua.cards");
export type RoamFacetHost = Parameters<typeof contribute>[0];

export const IMAGE_TYPES: ReadonlySet<string> = new Set([
	"image/png",
	"image/jpeg",
	"image/gif",
	"image/webp",
]);
export const MAX_IMAGES = 8;
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 32 * 1024 * 1024;

/** A card in the conversation. The agent knows it from its own call. */
export type CardData = {
	card: string;
	images?: CardImage[];
	refs?: CardEntity[];
	shared?: string[];
	sharedChoice?: SharedChoice;
	sharedNumber?: SharedNumber;
};
export type CardImage = {
	alias: string;
	ref: Extract<ImageRef, { kind: "entry" }>;
	mimeType: string;
};
export const CardShown = cardsPlugin.entry<CardData>("card");

/** Parts of the guide the agent has read, so it gets each only once. */
export const GuideRead = cardsPlugin.entry<{ parts: string[] }>("guide");
