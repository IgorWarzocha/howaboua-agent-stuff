// Plugin identity helper for howaboua.skills.

import { type contribute, plugin } from "@earendil-works/pi-roam/v1";

export type RoamFacetHost = Parameters<typeof contribute>[0];

export const skillsPlugin = plugin("howaboua.skills");
type SkillsValue = ReturnType<typeof skillsPlugin.thingValue>;
export type RoamContext = Parameters<SkillsValue["start"]>[2];
