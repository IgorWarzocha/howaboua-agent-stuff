// The maker of the howaboua.openai-responses plugin's names.

import { type contribute, plugin } from "@earendil-works/pi-roam/v1";

/** The maker of the plugin's names. */
export const openaiResponsesPlugin = plugin("howaboua.openai-responses");

export type RoamFacetHost = Parameters<typeof contribute>[0];
type ProviderValue = ReturnType<typeof openaiResponsesPlugin.thingValue>;
export type RoamSelf = Parameters<ProviderValue["at"]>[0];
export type RoamContext = Parameters<ProviderValue["start"]>[2];
