import type { Context } from "@earendil-works/pi-roam/v1";
import {
	AgentDoc,
	AssistantEntry,
	configure,
	type Conversation,
	type ConversationId,
	type Cursor,
	type EntryId,
	type Harness,
	LiveDoc,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import type { AgentSettings } from "../contract.ts";
import type { DiscordManagedThread } from "../discord/threads/managed-threads.ts";
import { ThreadMind, ThreadMinds } from "../memory/home.ts";
import { isInput } from "../memory/notes.ts";
import { discaPlugin } from "../plugin.ts";
import { discordSession } from "./session.ts";
import { sideAgent } from "./side-agent.ts";

const ThreadAnchor = discaPlugin.entry<{ channelId: string }>("thread-anchor");
const ThreadStart = discaPlugin.entry<{ channelId: string }>("thread-start");
/** What a thread keeps in view when the main conversation is too long to take along whole. */
const RECENT_MESSAGES = 8;
const QUOTE = 500;

/** Where a thread leaves the main conversation, and from where on it sees it. */
async function branchPoint(tx: Tx, id: ConversationId, limit: number) {
	const { run } = await tx.doc(LiveDoc, id);
	const start = (await tx.latestHeadMarker(id))?.head;
	const recent: EntryId[] = [];
	let at: EntryId | undefined;
	let used: number | undefined;
	let cursor: Cursor | undefined;
	do {
		const page = await tx.scanEntries(
			{
				conversationId: id,
				order: "descending",
				...(start === undefined ? {} : { minEntryId: start }),
			},
			64,
			cursor,
		);
		for (const entry of page.items) {
			const input = isInput(entry);
			// While a turn runs, its newest calls have no results yet. What started it is whole.
			if (at === undefined && (!run || input)) at = entry.id;
			if (at === undefined) continue;
			if (input && recent.length < RECENT_MESSAGES) recent.push(entry.id);
			const answer = AssistantEntry.is(entry) ? entry.model?.[0] : undefined;
			if (used === undefined && answer?.role === "assistant") {
				const { input: fresh, cacheRead, cacheWrite, output } = answer.usage;
				used = fresh + cacheRead + cacheWrite + output;
			}
		}
		cursor = page.next;
	} while (
		cursor !== undefined &&
		(used === undefined || recent.length < RECENT_MESSAGES)
	);
	const head = (used ?? 0) > limit / 2 ? recent.at(-1) : undefined;
	return { at, head };
}

function introduction({ name, seed, opener }: DiscordManagedThread) {
	const quote = (who: string, text: string) =>
		`- ${who}: ${JSON.stringify(text.length > QUOTE ? text.slice(0, QUOTE) + "…" : text)}`;
	return [
		`You’re in the Discord thread ${JSON.stringify(name)} from here on.`,
		...(seed.length || opener ? ["What it starts from:"] : []),
		...seed.map((post) =>
			quote(
				post.authoredByAgent ? "you" : JSON.stringify(post.senderName),
				post.text,
			),
		),
		...(opener ? [quote("you, opening it", opener.text)] : []),
	].join("\n");
}

/** Threads with their own train of thought: each a branch of the main conversation that shares its notes and history. */
export function createThreadMinds(
	harness: Harness,
	main: Conversation,
	settings: AgentSettings,
	report: (message: string) => void,
) {
	const known = new Set<ConversationId>();
	let delivery = Promise.resolve();

	async function all(context: Context) {
		const items = (await harness.snapshot(ThreadMinds, context))?.items ?? [];
		for (const { conversation } of items) known.add(conversation);
		return items;
	}
	async function find(channelId: string, context: Context) {
		return (await all(context)).find((item) => item.channelId === channelId);
	}

	async function deliver(context: Context) {
		for (const item of await all(context)) {
			const mind = await harness.snapshot(
				ThreadMind,
				item.conversation,
				context,
			);
			for (const note of mind?.owed ?? []) {
				// The same ID after a restart finds the note already written.
				await discordSession(main, harness).record(
					{
						id: `thread-note:${note.spellId}`,
						channelId: item.parentChannelId,
						senderName: `Your thread ${item.name}`,
						receivedAt: new Date(note.at).toISOString(),
						text: `Your thread ${JSON.stringify(item.name)} went quiet, no need to answer. You wrote down: ${note.text}\nAll of it: ${note.path}`,
					},
					context,
				);
				await main.commit(async (tx) => {
					const doc = await tx.doc(ThreadMind, item.conversation);
					doc.owed = (doc.owed ?? []).filter(
						({ spellId }) => spellId !== note.spellId,
					);
				}, context);
			}
		}
	}

	return {
		load: all,
		is: (id: ConversationId) => known.has(id),

		/** The thread's own conversation. None for a channel, a direct message or a thread from before this was on. */
		async open(channelId: string, context: Context) {
			if (!settings.threads.separate) return;
			const item = await find(channelId, context);
			if (!item) return;
			const conversation = await harness.conversation(
				item.conversation,
				context,
			);
			if (!conversation)
				throw new Error("The thread’s conversation is missing");
			return conversation;
		},

		async start(thread: DiscordManagedThread, context: Context) {
			const { channelId, parentChannelId, name } = thread;
			if (!settings.threads.separate || (await find(channelId, context)))
				return;
			const { at, head } = await main.commit(async (tx) => {
				const point = await branchPoint(
					tx,
					main.id,
					settings.threads.contextTokens,
				);
				return {
					...point,
					at:
						point.at ??
						(
							await tx.appendEntry(ThreadAnchor, main.id, {
								data: { channelId },
							})
						).id,
				};
			}, context);
			const agent = await harness.snapshot(AgentDoc, main.id, context);
			const branch = await main.fork(
				at,
				{
					ownership: { kind: "ownerless" },
					agent: sideAgent(settings.side, agent),
					init: async (tx, id) => {
						const minds = await tx.doc(ThreadMinds);
						const mind = await tx.doc(ThreadMind, id);
						if (minds.items.some((item) => item.channelId === channelId))
							throw new Error("The thread already has a conversation");
						Object.assign(mind, { main: main.id, channelId, name });
						const first = await tx.appendEntry(ThreadStart, id, {
							data: { channelId },
							...(head === undefined ? {} : { head }),
							model: [
								{
									role: "user",
									content: introduction(thread),
									timestamp: Date.now(),
								},
							],
						});
						minds.items.push({
							channelId,
							parentChannelId,
							name,
							conversation: id,
							from: first.id,
						});
					},
				},
				context,
			);
			known.add(branch.id);
		},

		/** Follows the settings and the main conversation's model, from the thread's next turn. */
		async refresh(conversation: Conversation, context: Context) {
			const wanted = sideAgent(
				settings.side,
				await harness.snapshot(AgentDoc, main.id, context),
			);
			await conversation.commit(async (tx) => {
				const agent = await tx.doc(AgentDoc, conversation.id);
				if (
					agent.model?.provider !== wanted.model?.provider ||
					agent.model?.modelId !== wanted.model?.modelId ||
					agent.thinkingLevel !== wanted.thinkingLevel
				)
					await configure(tx, conversation.id, wanted);
			}, context);
		},

		/** Puts what quiet threads wrote down into the main conversation. It starts no turn there. */
		bringHome(context: Context) {
			delivery = delivery
				.then(() => deliver(context))
				.catch(() => {
					if (!context.abortSignal?.aborted)
						report(
							"A note from a thread has not reached the main conversation.",
						);
				});
			return delivery;
		},
	};
}
