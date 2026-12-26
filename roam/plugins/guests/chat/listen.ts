// A chat tells the server what was said in it, so its guests hear every line once. It starts where they were last told,
// also after a restart, and keeps nothing of its own.
import type { Context, ThingId } from "@earendil-works/pi-roam/v1";
import {
	type Conversation,
	type EntryRecord,
	LiveDoc,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import type { ChatAgent } from "../agent.ts";
import type { Callable, Tag } from "../contract.ts";
import type { HubCalls } from "../hub.ts";
import { answersElsewhere, entriesAfter, exchangeBefore } from "./pages.ts";
import { namesIn } from "../tool-copy.ts";
import { lineOf, type Spoken, spoken } from "./spoken.ts";

const WINDOW = 8;

export function listen(
	conversation: Conversation,
	commit: <T>(read: (tx: Tx) => Promise<T>, context: Context) => Promise<T>,
	hub: HubCalls,
	present: () => ChatAgent | undefined,
	report: (error: unknown) => void,
	context: Context,
) {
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
		const last = spoken(items.toReversed(), present()).lines.findLast(
			({ person }) => person,
		);
		return last ? last.entry - 1 : ((items[0]?.id as number) ?? 0);
	}

	async function tagsIn(lines: readonly Spoken[], guests: readonly Callable[]) {
		const tags: Tag[] = [];
		for (const {
			entry,
			who,
			text,
			agent,
			guest,
			person,
			tagged,
			quiet,
		} of lines) {
			const found =
				agent && !quiet
					? guests.filter(
							(other) => other.guest !== guest && namesIn(text, other.name),
						)
					: [];
			const targets: { guest: ThingId; by: Tag["by"] }[] = [
				...found.map(({ guest: named }) => ({ guest: named, by: null })),
				...(person
					? tagged.map((named) => ({ guest: named, by: person }))
					: []),
			];
			if (!targets.length) continue;
			const around = await exchangeBefore(
				conversation,
				entry,
				present(),
				context,
			);
			for (const target of targets)
				tags.push({ ...target, entry, who, ...around });
		}
		return tags;
	}

	async function look() {
		const { guests, follows } = await hub.here(context);
		if (upTo === undefined) {
			const from = await start(follows.map(({ seen }) => seen));
			elsewhere = await answersElsewhere(
				conversation,
				from,
				present(),
				context,
			);
			upTo = from;
		}
		const settled = await commit(
			async (tx) => !(await tx.doc(LiveDoc, conversation.id)).run,
			context,
		);
		const entries = await entriesAfter(conversation, upTo, context);
		const heard = spoken(entries, present(), elsewhere);
		const tags = await tagsIn(heard.lines, guests);
		if (tags.length || follows.length)
			await hub.heard(
				{ lines: heard.lines.map(lineOf), tags, settled },
				context,
			);
		// Only now: after an error the same lines are read again.
		upTo = (entries.at(-1)?.id as number | undefined) ?? upTo;
		elsewhere = heard.elsewhere;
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
			if (ended || spoken(fresh, present()).lines.some(({ own }) => !own))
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
