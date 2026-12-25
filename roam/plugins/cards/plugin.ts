import { type contribute, plugin } from "@earendil-works/pi-roam/v1";

export const cardsPlugin = plugin("howaboua.cards");
export type RoamFacetHost = Parameters<typeof contribute>[0];

/** A card in the conversation. The agent knows it from its own call. */
export const CardShown = cardsPlugin.entry<{ card: string }>("card");

/** Parts of the guide the agent has read, so it gets each only once. */
export const GuideRead = cardsPlugin.entry<{ parts: string[] }>("guide");
