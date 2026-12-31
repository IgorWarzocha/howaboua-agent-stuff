import {
	arr,
	bool,
	obj,
	oneOf,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import { feedPlugin } from "../plugin.ts";

const feedWeb = plugin(feedPlugin.name);

export type HomeTab = "all" | "following" | "media";

// Plain strings are existing drafts and drafts without explicit recipients.
const Draft = union([
	str(),
	obj({
		text: str(),
		global: bool(),
		recipients: arr(obj({ handle: str(), actorId: str() })),
	}),
]);
export const FeedDraftSlot = feedWeb.pageSlot<Static<typeof Draft>>("draft", {
	initial: "",
	stored: { version: 1, schema: Draft, evict: "last" },
});

export const FeedHomeTabSlot = feedWeb.pageSlot<HomeTab>("home-tab", {
	initial: "all",
	stored: { version: 1, schema: oneOf("all", "following", "media") },
});
