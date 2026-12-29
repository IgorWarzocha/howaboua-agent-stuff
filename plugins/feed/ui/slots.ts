import { oneOf, str } from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import { feedPlugin } from "../plugin.ts";

const feedWeb = plugin(feedPlugin.name);

export type HomeTab = "all" | "following" | "media";

export const FeedDraftSlot = feedWeb.pageSlot<string>("draft", {
	initial: "",
	stored: { version: 1, schema: str(), evict: "last" },
});

export const FeedHomeTabSlot = feedWeb.pageSlot<HomeTab>("home-tab", {
	initial: "all",
	stored: { version: 1, schema: oneOf("all", "following", "media") },
});
