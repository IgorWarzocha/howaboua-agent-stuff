import { type contribute, plugin } from "@earendil-works/pi-roam/v1";

export const botsPlugin = plugin("howaboua.bots");
export type RoamFacetHost = Parameters<typeof contribute>[0];
type Value = ReturnType<typeof botsPlugin.thingValue>;
export type RoamContext = Parameters<Value["start"]>[2];
