import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { BoardKind } from "@earendil-works/pi-roam/v1/canvas";
import type { RoamContext } from "../plugin.ts";

// The caller checks the viewer's grant before reading with the server root.
// Canvas bounds the whole snapshot (ITEMS_MAX items, TEXT_TOTAL_MAX characters).
export async function readCanvasText(
	ctx: RoamContext,
	workspace: WorkspaceId,
	thing: ThingId,
): Promise<string> {
	const board = await ctx.get(BoardKind.contract, { workspace, thing });
	if (!board.readItems) throw new Error("Canvas items are unavailable");
	const { items } = await board.readItems({}, ctx);
	const texts: string[] = [];
	for (const { body } of items) {
		if (body.kind === "text") texts.push(body.text);
	}
	return texts.join("\n");
}
