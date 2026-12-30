import {
	isChordError,
	type KindName,
	type ThingId,
	ThingPlace,
	ThingsList,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { getThingWith } from "@earendil-works/pi-roam/v1/worker/harness";
const THING_ID_SHAPE = /^[a-zA-Z0-9_-]{6,128}$/;

export function isMissingOrUnserved(error: unknown): boolean {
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
export async function resolveThingKind(
	id: string,
	ctx: Parameters<typeof getThingWith>[3],
): Promise<string | undefined> {
	if (!THING_ID_SHAPE.test(id)) return undefined;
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
