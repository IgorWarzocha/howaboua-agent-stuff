// Shared Layer 1 image sources registry and verbatim known ImageKind readers.
import {
	type Context,
	editor,
	type IdOf,
	method,
	obj,
	oneOf,
	plugin,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { getThingWith } from "@earendil-works/pi-roam/v1/worker/harness";

import { isMissingOrUnserved, resolveThingKind } from "./access.ts";

type ResolvedImageFormat = "png" | "jpeg" | "webp" | "gif" | "svg";

export type ResolvedImage = {
	readonly format: ResolvedImageFormat;
	readonly data: string;
	readonly name?: string;
};

/** Resolves an image handle or Thing ID to base64 bytes; returns undefined when not owned by this source. */
export type ImageSource = (
	ref: string,
	context: Context,
) => Promise<ResolvedImage | undefined>;

/** Optional image sources served by `howaboua.imagegen` on the session worker. */
export const ImageSources = plugin("howaboua.imagegen").registry<
	ImageSource,
	readonly ImageSource[]
>("image-sources", { version: 1 });

const imagegenPlugin = plugin("howaboua.imagegen");
const ImagegenImageData = obj({
	format: oneOf("png", "jpeg", "webp", "gif", "svg"),
	data: str(),
});

/** Verbatim wire contract matching `howaboua.imagegen.image` v1. */
export const ImagegenImageKindRef = imagegenPlugin.thing("image", {
	version: 1,
	make: { atLeast: editor },
	state: {},
	input: ImagegenImageData,
	methods: { readImage: method(obj({}), ImagegenImageData) },
	ticks: {
		read: {
			label: { namespace: "howaboua.imagegen", key: "read", params: [] },
			gives: ["readImage"],
			atLeast: viewer,
		},
	},
});

const grokPlugin = plugin("howaboua.grok-tools");
const GrokImageData = obj({
	format: oneOf("jpg", "png", "webp"),
	data: str(),
});

/** Verbatim wire contract matching `howaboua.grok-tools.image` v1. */
export const GrokImageKindRef = grokPlugin.thing("image", {
	version: 1,
	make: { atLeast: editor, for: "agents" },
	input: GrokImageData,
	state: {},
	methods: { readImage: method(obj({}), GrokImageData) },
	ticks: {
		read: {
			label: { namespace: "howaboua.grok-tools", key: "read", params: [] },
			gives: ["readImage"],
			atLeast: viewer,
		},
	},
});

/**
 * Reads a known image Thing (`howaboua.imagegen.image` or `howaboua.grok-tools.image`) directly
 * through Roam's native `getThingWith(..., "read", ctx)` — works standalone even when neither
 * `howaboua.imagegen` nor `ImageSources` is installed. Returns `undefined` when `id` is not a
 * reachable known image Thing.
 */
export async function readKnownImageThing(
	id: string,
	ctx: Parameters<typeof getThingWith>[3],
	knownKind?: string,
): Promise<ResolvedImage | undefined> {
	const kind = knownKind ?? (await resolveThingKind(id, ctx));
	if (kind === ImagegenImageKindRef.name) {
		try {
			const ref = await getThingWith(
				ImagegenImageKindRef,
				id as IdOf<typeof ImagegenImageKindRef>,
				"read",
				ctx,
			);
			const { format, data } = await ref.readImage({}, ctx);
			return { format, data, name: ref.name.value };
		} catch (error) {
			if (!isMissingOrUnserved(error)) throw error;
		}
		return undefined;
	}
	if (kind === GrokImageKindRef.name) {
		try {
			const ref = await getThingWith(
				GrokImageKindRef,
				id as IdOf<typeof GrokImageKindRef>,
				"read",
				ctx,
			);
			const { format, data } = await ref.readImage({}, ctx);
			return {
				format: format === "jpg" ? "jpeg" : format,
				data,
				name: ref.name.value,
			};
		} catch (error) {
			if (!isMissingOrUnserved(error)) throw error;
		}
	}
	return undefined;
}
