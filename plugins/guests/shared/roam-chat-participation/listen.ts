// Stateless conversation watcher shared by Bots and Guests chat workers.
import type { Context, PersonId } from "@earendil-works/pi-roam/v1";
import {
	type Conversation,
	type EntryRecord,
	LiveDoc,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import {
	answersElsewhere,
	type ChatAgentLike,
	type ChatLine,
	entriesAfter,
	exchangeBefore,
	type PageParser,
} from "./pages.ts";

const WINDOW = 8;

export type ChatListenerOptions<
	TLine extends ChatLine,
	TSpoken extends {
		readonly entry: number;
		readonly person?: PersonId;
		readonly own?: boolean;
	},
	TTarget,
	TTag,
> = {
	readonly conversation: Conversation;
	readonly commit: <T>(
		read: (tx: Tx) => Promise<T>,
		context: Context,
	) => Promise<T>;
	readonly present: () => ChatAgentLike | undefined;
	readonly parser: PageParser<TLine, TSpoken>;
	readonly here: (context: Context) => Promise<{
		readonly targets: readonly TTarget[];
		readonly follows: readonly { readonly seen: number }[];
	}>;
	readonly heard: (
		news: {
			readonly lines: TLine[];
			readonly tags: TTag[];
			readonly settled: boolean;
		},
		context: Context,
	) => Promise<unknown>;
	readonly tagsIn: (
		lines: readonly TSpoken[],
		targets: readonly TTarget[],
		before: (
			entry: number,
		) => Promise<{ before: TLine[]; older: number | null }>,
	) => Promise<TTag[]>;
	readonly report: (error: unknown) => void;
	readonly context: Context;
};

/** Watches a conversation from its oldest follower `seen` entry and forwards each line once. */
export function createChatListener<
	TLine extends ChatLine,
	TSpoken extends {
		readonly entry: number;
		readonly person?: PersonId;
		readonly own?: boolean;
	},
	TTarget,
	TTag,
>(options: ChatListenerOptions<TLine, TSpoken, TTarget, TTag>) {
	const {
		conversation,
		commit,
		present,
		parser,
		here,
		heard,
		tagsIn,
		report,
		context,
	} = options;
	let upTo: number | undefined;
	let elsewhere = false;
	let looking = Promise.resolve();
	let again = false;

	/** The first look also covers the message that woke this chat. */
	async function start(seen: readonly number[]) {
		if (seen.length) return Math.min(...seen);
		const { items } = await conversation.entries(
			{ order: "descending" },
			WINDOW,
			undefined,
			context,
		);
		const last = parser
			.spoken(items.toReversed(), present())
			.lines.findLast(({ person }) => person);
		return last ? last.entry - 1 : ((items[0]?.id as number) ?? 0);
	}

	async function look() {
		const { targets, follows } = await here(context);
		if (upTo === undefined) {
			const from = await start(follows.map(({ seen }) => seen));
			elsewhere = await answersElsewhere(
				conversation,
				from,
				present(),
				parser,
				context,
			);
			upTo = from;
		}
		const settled = await commit(
			async (tx) => !(await tx.doc(LiveDoc, conversation.id)).run,
			context,
		);
		const entries = await entriesAfter(conversation, upTo, context);
		const news = parser.spoken(entries, present(), elsewhere);
		const tags = await tagsIn(news.lines, targets, (entry) =>
			exchangeBefore(conversation, entry, present(), parser, context),
		);
		if (tags.length || follows.length)
			await heard(
				{ lines: news.lines.map(parser.lineOf), tags, settled },
				context,
			);
		// Only now: after an error the same lines are read again.
		upTo = (entries.at(-1)?.id as number | undefined) ?? upTo;
		elsewhere = news.elsewhere;
	}

	function changed() {
		if (again) return;
		again = true;
		looking = looking.then(async () => {
			again = false;
			await look().catch((error: unknown) => {
				if (!context.abortSignal?.aborted) report(error);
			});
		});
	}

	return async () => {
		const watch = await conversation.watch(context, { min: WINDOW });
		let last = 0;
		let running = false;
		const frame = ({
			entries,
			docs,
		}: {
			entries: readonly EntryRecord[];
			docs: Readonly<Record<string, unknown>>;
		}) => {
			const fresh = entries.filter(({ id }) => (id as number) > last);
			last = (entries.at(-1)?.id as number | undefined) ?? last;
			const live = docs[LiveDoc.definition.kind] as
				| { run?: unknown }
				| undefined;
			const ended = running && !live?.run;
			running = !!live?.run;
			if (
				ended ||
				parser.spoken(fresh, present()).lines.some(({ own }) => !own)
			)
				changed();
		};
		watch.start(async (call) => {
			if (call.kind === "value") frame(call.value);
		});
		frame(watch.value);
		changed();
		return () => watch.stop();
	};
}
