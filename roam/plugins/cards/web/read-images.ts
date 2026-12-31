import {
	BACKGROUND_CONTEXT,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import type {
	AgentConversation,
	ImageReference,
} from "@earendil-works/pi-roam/v1/sessions";
import type { Held } from "@earendil-works/pi-roam/v1/web";
import type { CardImage as FrameImage } from "../frame-messages.ts";
import {
	type CardImage,
	IMAGE_TYPES,
	MAX_IMAGES,
	MAX_IMAGE_BYTES,
	MAX_TOTAL_BYTES,
} from "../plugin.ts";

export type ImageReader = Pick<
	NonNullable<Held<typeof AgentConversation>["can"]["read"]>,
	"entries" | "image"
>;

// Only the projected feed tells us which parts the viewer can see. In particular,
// an image in a mention expansion becomes an empty text part at the same index.
type FeedEntry = {
	readonly id: number;
	readonly model?: readonly {
		content: string | readonly (ImageReference | { type: string })[];
	}[];
};

function visible(
	entry: FeedEntry | undefined,
	{ ref, mimeType }: CardImage,
): boolean {
	if (entry?.id !== ref.entry) return false;
	const content = entry.model?.[ref.message]?.content;
	const image = typeof content === "string" ? undefined : content?.[ref.part];
	if (image?.type !== "image" || !("ref" in image)) return false;
	const { width, height } = image;
	return (
		image.ref.kind === "entry" &&
		image.ref.entry === ref.entry &&
		image.ref.message === ref.message &&
		image.ref.part === ref.part &&
		image.mimeType === mimeType &&
		width !== null &&
		height !== null &&
		width > 0 &&
		height > 0 &&
		width * height <= 16_000_000
	);
}

/** Resolve only committed bindings, one at a time to bound the bytes in flight. */
export async function readImages(
	read: ImageReader,
	images: readonly CardImage[],
	signal: AbortSignal,
): Promise<FrameImage[]> {
	const ctx = withAbortSignal(signal, BACKGROUND_CONTEXT);
	const entries = new Map<number, FeedEntry | undefined>();
	const loaded: FrameImage[] = [];
	let remaining = MAX_TOTAL_BYTES;
	for (const binding of images.slice(0, MAX_IMAGES)) {
		if (signal.aborted || remaining <= 0) break;
		const { alias, ref, mimeType } = binding;
		if (ref.kind !== "entry" || !IMAGE_TYPES.has(mimeType)) continue;
		try {
			if (!entries.has(ref.entry)) {
				const page = await read.entries(
					{ minEntry: ref.entry, maxEntry: ref.entry, limit: 1 },
					ctx,
				);
				entries.set(ref.entry, page.items[0] as FeedEntry | undefined);
			}
			if (signal.aborted || !visible(entries.get(ref.entry), binding)) continue;
			const bytes = await read.image(ref, ctx);
			remaining -= bytes.byteLength;
			if (signal.aborted || remaining < 0) break;
			if (bytes.byteLength > 0 && bytes.byteLength <= MAX_IMAGE_BYTES)
				loaded.push({ alias, bytes, mime: mimeType });
		} catch {
			// The frame shows an unavailable image for each missing alias.
		}
	}
	return loaded;
}
