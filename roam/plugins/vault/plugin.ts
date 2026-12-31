import { type contribute, plugin } from "@earendil-works/pi-roam/v1";

export const vaultPlugin = plugin("howaboua.vault");
export type RoamFacetHost = Parameters<typeof contribute>[0];
type Value = ReturnType<typeof vaultPlugin.thingValue>;
export type RoamContext = Parameters<Value["start"]>[2];

export const VaultApp = vaultPlugin.app("app");
export const VaultWorkspaceView = vaultPlugin.view("workspace");
export const VaultThingView = vaultPlugin.view("vault");
