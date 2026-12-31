import {
	AssistantEntry,
	constant,
	type Context,
	defineFacet,
} from "@earendil-works/pi-roam/v1";
import {
	conversationId,
	INPUT_ENTRY,
	inputAuthor,
} from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	type Conversation,
	type EntryId,
} from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { SocialTaps, socialEmoji } from "./contract.ts";

type Total = { entry: string; emoji: string; count: number };
type Bucket = Total & { conversation: string; expires: number };

async function committedMessage(
	found: Conversation,
	entry: EntryId,
	ctx: Context,
) {
	const page = await found.entries(
		{ minEntryId: entry, maxEntryId: entry },
		1,
		undefined,
		ctx,
	);
	const row = page.items[0];
	if (!row || row.id !== entry) return false;
	const message = row.model?.[0];
	if (row.kind === INPUT_ENTRY)
		return inputAuthor(row)?.kind === "person" && message?.role === "user";
	return (
		AssistantEntry.is(row) &&
		message?.role === "assistant" &&
		!message.content.some((part) => part.type === "toolCall") &&
		message.content.some(
			(part) => part.type === "text" && /\S/u.test(part.text),
		)
	);
}

export default defineFacet((host) => {
	// One worker per session. Fixed windows keep a popular message from living forever.
	const buckets: Bucket[] = [];
	const readers = new Set<() => void>();
	let timer: ReturnType<typeof setTimeout> | undefined;
	function publish() {
		clearTimeout(timer);
		const now = Date.now();
		while (buckets.length && buckets[0]!.expires <= now) buckets.shift();
		for (const sync of readers) sync();
		if (buckets.length) {
			timer = setTimeout(publish, buckets[0]!.expires - now);
			timer.unref();
		}
	}

	host.serve(
		SocialTaps,
		({ conversation }, principal, { granted }, obj) => {
			const human = principal.kind === "person" && granted.has("read");
			const canTap = human && !!principal.signIn && !granted.has("send");
			const harness = obj.registry(SessionHarness);
			const totals = obj.writable<Total[]>([]);
			const sync = () =>
				totals.set(
					buckets
						.filter((row) => row.conversation === conversation)
						.map(({ entry, emoji, count }) => ({ entry, emoji, count })),
				);
			if (human)
				obj.open(
					async () => {
						readers.add(sync);
						publish();
					},
					() => {
						readers.delete(sync);
					},
				);
			return {
				canTap: () => constant(canTap),
				totals: () => obj.derive([totals], ([rows]) => rows),
				tap: async ({ entry, emoji }, ctx) => {
					const id = Number(entry);
					if (
						!canTap ||
						ctx.principal?.kind !== "person" ||
						!ctx.principal.signIn ||
						!socialEmoji.includes(emoji) ||
						!Number.isSafeInteger(id) ||
						id <= 0 ||
						String(id) !== entry ||
						!Number.isSafeInteger(conversationId(conversation))
					)
						return false;
					const current = harness.value;
					if (!current || current.closing) return false;
					await current.ready(ctx);
					const found = await current.durable.conversation(
						conversationId(conversation),
						ctx,
					);
					if (
						!found ||
						!(await committedMessage(found, id as EntryId, ctx)) ||
						ctx.abortSignal?.aborted ||
						current.closing ||
						!readers.has(sync)
					)
						return false;
					const now = Date.now();
					const bucket = buckets.find(
						(row) =>
							row.conversation === conversation &&
							row.entry === entry &&
							row.emoji === emoji &&
							row.expires > now,
					);
					if (bucket) {
						if (bucket.count >= 99) return false;
						bucket.count++;
					} else {
						if (buckets.length >= 128) buckets.shift();
						buckets.push({
							conversation,
							entry,
							emoji,
							count: 1,
							expires: now + 60_000,
						});
					}
					publish();
					return true;
				},
			};
		},
		{ admit: admitBySessionAccess(SocialTaps) },
	);
});
