import {
	editor,
	type IdOf,
	method,
	obj,
	oneOf,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { grokPlugin } from "./plugin.ts";
import type { HostedResults } from "./shared/results.ts";
import { messages } from "./messages.ts";
export const ImageView = grokPlugin.view("image");
export const ImageData = obj({
	format: oneOf("jpg", "png", "webp"),
	data: str(),
});
export const ImageKind = grokPlugin.thing("image", {
	version: 1,
	make: { atLeast: editor, for: "agents" },
	input: ImageData,
	state: {},
	methods: { readImage: method(obj({}), ImageData) },
	ticks: {
		read: {
			label: messages.message("read"),
			gives: ["readImage"],
			atLeast: viewer,
		},
	},
});
export type SavedImages = HostedResults<{
	id: IdOf<typeof ImageKind>;
}>["images"];
export const HostedResultsEntry = grokPlugin.entry<{
	images: SavedImages;
	sources: string[];
}>("results");
