import type { Context } from "@earendil-works/pi-roam/v1";
import {
	type Conversation,
	defineDoc,
	type EntryId,
} from "@earendil-works/pi-roam/v1/worker";
import { createCodexRequestId } from "../shared/codex-transport.js";

const CodexIdentity = defineDoc<{
	window?: { marker: EntryId | null; number: number; id: string };
	turn?: { first: EntryId; id: string };
}>({
	kind: "howaboua.codex-provider.identity",
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({}),
	checkpointWhen: () => true,
});

/** Compaction can advance the context window without ending the current run. */
export async function codexIdentity(
	conversation: Conversation,
	first: EntryId,
	context: Context,
) {
	return conversation.commit(async (tx) => {
		const state = await tx.doc(CodexIdentity, conversation.id);
		const marker = (await tx.latestHeadMarker(conversation.id))?.id ?? null;
		if (state.window?.marker !== marker) {
			state.window = {
				marker,
				number: state.window ? state.window.number + 1 : 0,
				id: createCodexRequestId(),
			};
		}
		if (state.turn?.first !== first) {
			state.turn = { first, id: createCodexRequestId() };
		}
		return {
			turnId: state.turn.id,
			windowNumber: state.window.number,
			contextWindowId: state.window.id,
		};
	}, context);
}
