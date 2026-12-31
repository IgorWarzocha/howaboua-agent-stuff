import {
	type ConversationId,
	defineDoc,
	type EntryId,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";

/** What a thread's own train of thought knows about itself. Empty for every other conversation. */
export const ThreadMind = defineDoc<{
	main?: ConversationId;
	channelId?: string;
	name?: string;
	/** Notes for the main conversation that haven't reached it yet. */
	owed?: { spellId: string; path: string; text: string; at: number }[];
}>({
	kind: "howaboua.disca.thread-mind",
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	checkpointWhen: () => true,
	initial: () => ({}),
});

/** Only a dream fork itself, never a child forked from one. */
export const DreamMind = defineDoc<{
	dream?: boolean;
	page?: { main: ConversationId; spell: string; saved?: string };
}>({
	kind: "howaboua.disca.dream-mind",
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	checkpointWhen: () => true,
	initial: () => ({}),
});

/** Every thread that thinks for itself, oldest first. */
export const ThreadMinds = defineDoc<{
	items: {
		channelId: string;
		parentChannelId: string;
		name: string;
		conversation: ConversationId;
		/** Its first entry of its own. Everything before is the main conversation's. */
		from: EntryId;
	}[];
}>({
	kind: "howaboua.disca.thread-minds",
	version: 1,
	scope: "session",
	checkpointWhen: () => true,
	initial: () => ({ items: [] }),
});

/** Where a conversation's notes live. Threads share the main conversation's, dreams keep a copy. */
export const notesHome = async (tx: Tx, id: ConversationId) =>
	(await tx.doc(ThreadMind, id)).main ?? id;
