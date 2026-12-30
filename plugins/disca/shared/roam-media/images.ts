// Shared Layer 1 image sources registry and verbatim known ImageKind readers.
import {
	type Context,
	editor,
	type IdOf,
	isChordError,
	type KindName,
	method,
	obj,
	oneOf,
	plugin,
	str,
	type ThingId,
	ThingPlace,
	ThingsList,
	viewer,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { getThingWith } from "@earendil-works/pi-roam/v1/worker/harness";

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
const ImagegenImageKindRef = imagegenPlugin.thing("image", {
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
const GrokImageKindRef = grokPlugin.thing("image", {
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

const THING_ID_SHAPE = /^[a-zA-Z0-9_-]{6,128}$/;

function isMissingOrUnserved(error: unknown): boolean {
	if (!isChordError(error)) return false;
	if (
		error.code === "gone" ||
		error.code === "invalid" ||
		(error.code === "unavailable" &&
			error.message.includes("is not served here"))
	)
		return true;
	if (error.code !== "forbidden") return false;
	const details = error.details;
	if (!details || typeof details !== "object" || !("message" in details))
		return false;
	const message = (
		details as { message?: { namespace?: string; key?: string } }
	).message;
	return (
		message?.namespace === "pi.things" &&
		(message.key === "notReachable" || message.key === "notGiven")
	);
}

async function kindInWorkspace(
	workspace: WorkspaceId,
	from: "" | "here",
	id: string,
	ctx: Parameters<typeof getThingWith>[3],
): Promise<string | undefined> {
	const listed = await ctx.get(ThingsList, {
		workspace,
		kind: "" as KindName,
		from,
	});
	const watch = await listed.list.watch(ctx);
	try {
		return watch.value.rows.find((row) => row.thing === id)?.kind;
	} finally {
		await watch.stop();
	}
}

/**
 * Discovers a Thing's kind via core `pi.things` (`ThingsList` / `ThingPlace`) before opening any
 * optional plugin contract, avoiding Chord's 60s `unbound_long` wait when a sibling plugin is absent.
 */
async function resolveThingKind(
	id: string,
	ctx: Parameters<typeof getThingWith>[3],
): Promise<string | undefined> {
	const principal = ctx.principal;
	if (principal?.kind !== "worker") return undefined;
	const session = principal.session as unknown as WorkspaceId;
	try {
		const local = await kindInWorkspace(session, "", id, ctx);
		if (local) return local;
	} catch (error) {
		if (!isMissingOrUnserved(error)) throw error;
	}
	try {
		const place = await ctx.get(ThingPlace, { thing: id as ThingId });
		const owner = place.workspace.value;
		if (!owner || owner === session) return undefined;
		return await kindInWorkspace(owner, "here", id, ctx);
	} catch (error) {
		if (!isMissingOrUnserved(error)) throw error;
		return undefined;
	}
}

/**
 * Reads a known image Thing (`howaboua.imagegen.image` or `howaboua.grok-tools.image`) directly
 * through Roam's native `getThingWith(..., "read", ctx)` — works standalone even when neither
 * `howaboua.imagegen` nor `ImageSources` is installed. Returns `undefined` when `id` is not a
 * reachable known image Thing.
 */
export async function readKnownImageThing(
	id: string,
	ctx: Parameters<typeof getThingWith>[3],
): Promise<ResolvedImage | undefined> {
	if (!THING_ID_SHAPE.test(id)) return undefined;
	const kind = await resolveThingKind(id, ctx);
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
