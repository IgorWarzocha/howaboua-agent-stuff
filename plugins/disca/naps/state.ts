import {
	type ConversationId,
	defineDoc,
	defineDocFamily,
	type EntryId,
	InboxDoc,
	LiveDoc,
	type SubmissionId,
	type TaskId,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import { discaPlugin } from "../plugin.ts";

export const napToolName = "disca_nap";

/** Why the agent tidies up privately. Not given: a real nap, whose journal waits for the next waking message. */
export type Rest = "thread" | "full";

export const NapInput = discaPlugin.entry<never>("nap");
export const NapEnd = discaPlugin.entry<{ first: EntryId }>("nap-end");
export const WakeWindow = discaPlugin.entry<{ at: number }>("wake-window");

type DreamNotice = { document: string; title: string };

export const NapState = defineDoc<{
	journal?: { path: string };
	active?: {
		task: TaskId<boolean>;
		input: SubmissionId;
		window: EntryId | null;
		first: EntryId;
		spellId: string;
		reason?: Rest;
	};
	/** A saved journal that lets the next real wake after a long enough quiet open a fresh window. */
	armed?: {
		spellId: string;
		idleSinceMs: number;
		window: EntryId | null;
		path: string;
		end: EntryId;
		sha256: string;
	};
	pendingDreams?: DreamNotice[];
	wake?: {
		dreams?: DreamNotice[];
		input: SubmissionId;
		path: string;
		at: number;
	};
}>({
	kind: "howaboua.disca.nap",
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	checkpointWhen: () => true,
	initial: () => ({}),
});

export const NapSpell = defineDocFamily<
	{
		task?: TaskId<boolean>;
		save?: { task: TaskId; sha256: string; text?: string };
	},
	null
>({
	kind: "howaboua.disca.nap-spell",
	version: 1,
	family: true,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	checkpointWhen: () => true,
	initial: () => ({}),
});

export const windowOf = async (tx: Tx, id: ConversationId) =>
	(await tx.latestHeadMarker(id))?.id ?? null;

/** Nothing running or waiting, also no cell still working from an earlier turn. */
export async function quiet(tx: Tx, id: ConversationId) {
	if (
		(await tx.doc(LiveDoc, id)).run ||
		(await tx.doc(InboxDoc, id)).items.length
	)
		return false;
	let cursor;
	do {
		const page = await tx.scanTasks(
			{ conversationId: id, background: false },
			64,
			cursor,
		);
		if (page.items.some((task) => task.state.status !== "terminal"))
			return false;
		cursor = page.next;
	} while (cursor !== undefined);
	return true;
}
