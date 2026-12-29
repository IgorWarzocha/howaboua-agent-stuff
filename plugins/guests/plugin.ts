import { type contribute, plugin } from "@earendil-works/pi-roam/v1";

export const guestsPlugin = plugin("howaboua.guests");
export type RoamFacetHost = Parameters<typeof contribute>[0];
type Value = ReturnType<typeof guestsPlugin.thingValue>;
export type RoamContext = Parameters<Value["start"]>[2];
