import type { Context } from "@earendil-works/pi-roam/v1";
import {
	inputAuthor,
	type inputDraft,
} from "@earendil-works/pi-roam/v1/harness";
import {
	type Conversation,
	type EntryRecord,
	LiveDoc,
} from "@earendil-works/pi-roam/v1/worker";
import { JobTurn } from "../roam-waits/worker.ts";

type Draft = ReturnType<typeof inputDraft> & { readonly requestId: string };

/** A routed run sends its entire answer elsewhere. Check every placed input and admit in one commit. */
export function tryHome(
	conversation: Conversation,
	draft: Draft,
	context: Context,
	outside?: (entry: EntryRecord) => boolean,
) {
	return conversation.commit(async (tx) => {
		const id = conversation.id;
		if (await tx.submissionByRequest(id, draft.requestId)) return true;
		const { run } = await tx.doc(LiveDoc, id);
		if (run) {
			if (!run.inputs.length) return false;
			for (const input of run.inputs) {
				const placed = await tx.submission(input);
				if (placed?.type !== "input" || placed.status !== "placed")
					return false;
				const entry = await tx.entry(placed.entry);
				if (!entry) return false;
				if (JobTurn.is(entry) && entry.data.home) continue;
				if (!inputAuthor(entry) || outside?.(entry)) return false;
			}
		}
		await conversation.admit(tx, { ...draft, whenBusy: "steer" });
		return true;
	}, context);
}

/** Callers without an outbox wait outside the transaction and recheck the new run. */
export async function submitHome(
	conversation: Conversation,
	draft: Draft,
	context: Context,
) {
	while (!(await tryHome(conversation, draft, context))) {
		await conversation.waitForIdle(context);
	}
}
