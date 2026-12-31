import { plugin } from "@earendil-works/pi-roam/v1";

export const profilePlugin = plugin("howaboua.profile");
type Value = ReturnType<typeof profilePlugin.thingValue>;
export type RoamContext = Parameters<Value["start"]>[2];
