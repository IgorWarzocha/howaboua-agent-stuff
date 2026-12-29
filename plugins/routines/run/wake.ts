import type { Context } from "@earendil-works/pi-roam/v1";
import {
	conversationId,
	type ConversationKey,
	INPUT_ENTRY,
	inputAuthor,
	inputDraft,
} from "@earendil-works/pi-roam/v1/harness";
import {
	LiveDoc,
	type SubmissionId,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { author } from "../author.ts";
import {
	JobTurn,
	type persistentWaits,
	routinePlugin,
} from "../shared/roam-waits/worker.ts";

// A tagged chat gets the entire run's final answer. Never mix a routine into routed or unknown inputs.
async function local(tx: Tx, inputs: readonly SubmissionId[]) {
	for (const id of inputs) {
		const input = await tx.submission(id);
		if (input?.type !== "input" || input.status !== "placed") return false;
		const entry = await tx.entry(input.entry);
		if (!entry) return false;
		if (JobTurn.is(entry) && entry.data.home) continue;
		if (entry.kind !== INPUT_ENTRY) return false;
		const by = inputAuthor(entry);
		if (!by || (by.kind === "plugin" && by.plugin !== routinePlugin))
			return false;
	}
	return inputs.length > 0;
}

export async function steerWake(
	open: OpenHarness,
	main: ConversationKey,
	name: string,
	text: string,
	requestId: string,
	waits: ReturnType<typeof persistentWaits>,
	ctx: Context,
) {
	const id = conversationId(main);
	const conversation = await open.durable.conversation(id, ctx);
	if (!conversation) throw new Error("The conversation is gone");
	// Check and admit together: a different run must never inherit this steer.
	return open.durable.commit(async (tx) => {
		const run = (await tx.doc(LiveDoc, id)).run;
		if (
			!run?.first ||
			run.afterRun ||
			run.yield ||
			!waits(id, run.first) ||
			!(await local(tx, run.inputs)) ||
			open.closing
		)
			return false;
		await conversation.admit(tx, {
			...inputDraft(author(name), text, []),
			requestId,
			whenBusy: "steer",
		});
		return true;
	}, ctx);
}
