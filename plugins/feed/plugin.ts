import { type contribute, plugin } from "@earendil-works/pi-roam/v1";

export const feedPlugin = plugin("howaboua.feed");
export type RoamFacetHost = Parameters<typeof contribute>[0];
type Value = ReturnType<typeof feedPlugin.thingValue>;
export type RoamContext = Parameters<Value["start"]>[2];

export const FeedApp = feedPlugin.app("app");
export const FeedWorkspaceView = feedPlugin.view("workspace");
export const FeedThingView = feedPlugin.view("feed");
