// A bot's side: its answer to news from a chat goes back there.
import type { Context } from "@earendil-works/pi-roam/v1";
import { drawnInput } from "@earendil-works/pi-roam/v1/harness";
import {
	type Conversation,
	type EntryRecord,
	GenerationTask,
	hook,
	LiveDoc,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import { finalAnswer, isNews, textOf } from "../chat/spoken.ts";
import type { ChatNews } from "../contract.ts";
import type { HubCalls } from "../hub.ts";

const LOOK_BACK = 100;
const newsIn = (entry: EntryRecord) =>
	isNews(entry) ? (drawnInput(entry)?.data as ChatNews | undefined) : undefined;

export const answers = (
	conversation: (
		id: number,
		context: Context,
	) => Promise<Conversation | undefined>,
	hub: HubCalls,
	report: (error: unknown) => void,
) =>
	hook(GenerationTask, {
		async onRunEnd(end, api, context) {
			if (!end.first) return;
			const own = await conversation(api.conversationId, context);
			if (!own) return;
			const { items } = await own.entries(
				{
					minEntryId: end.first,
					...(end.last === undefined ? {} : { maxEntryId: end.last }),
					order: "ascending",
				},
				LOOK_BACK,
				undefined,
				context,
			);
			// News steered in later is in the same run: one turn, one answer.
			for (const news of items.flatMap((entry) => newsIn(entry) ?? [])) {
				const answer =
					end.kind === "answered"
						? (
								await own.entries(
									{ minEntryId: end.answer, maxEntryId: end.answer },
									1,
									undefined,
									context,
								)
							).items[0]
						: undefined;
				await hub
					.answered(
						{
							request: news.request,
							text: textOf(answer?.model?.[0]?.content),
							failed: !answer,
						},
						context,
					)
					.catch(report);
			}
		},
	});

/** A turn that ended while nobody was listening, such as right before a restart. */
export async function catchUp(
	conversation: Conversation,
	commit: <T>(read: (tx: Tx) => Promise<T>, context: Context) => Promise<T>,
	hub: HubCalls,
	context: Context,
) {
	const busy = await commit(
		async (tx) => !!(await tx.doc(LiveDoc, conversation.id)).run,
		context,
	);
	if (busy) return;
	const { items } = await conversation.entries(
		{ order: "descending" },
		LOOK_BACK,
		undefined,
		context,
	);
	const at = items.findIndex((entry) => newsIn(entry));
	const news = at < 0 ? undefined : newsIn(items[at]!);
	if (!news) return;
	const answer = items
		.slice(0, at)
		.toReversed()
		.map(finalAnswer)
		.find((text) => text !== undefined);
	await hub.answered(
		{ request: news.request, text: answer ?? "", failed: answer === undefined },
		context,
	);
}
