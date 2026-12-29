import type { contribute } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { grokPlugin } from "./plugin.ts";
import { ImageKind, ImageData } from "./images.ts";
const Original = grokPlugin.thingValue(ImageKind, "original", {
	version: 1,
	schema: ImageData,
	empty: { format: "jpg" as const, data: "" },
});
export function registerImages(host: Parameters<typeof contribute>[0]) {
	thingServer(host, ImageKind, {
		values: [Original],
		making: async ({ thing, input }, ctx) => {
			await Original.start(thing, input, ctx);
		},
		implement: ({ thing, self }) => {
			const original = Original.at(self, thing);
			return { readImage: async () => original.value.value };
		},
	});
}
