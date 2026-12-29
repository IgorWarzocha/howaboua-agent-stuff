// Transcript pagination and exchange-window helpers shared by Bots and Guests.
import type { Context } from "@earendil-works/pi-roam/v1";
import type {
	Conversation,
	EntryId,
	EntryRecord,
} from "@earendil-works/pi-roam/v1/worker";
import { cut } from "./text.ts";

const SCAN = 100;
const MAX_SCANS = 20;
const PAGE_LINES = 30;
const PAGE_CHARS = 16_000;
const LINE_CHARS = 4_000;
const BEFORE_CHARS = 600;

export type ChatAgentLike = {
	readonly name: string;
	readonly outside?: (entry: EntryRecord) => boolean;
};

export type ChatLine = {
	readonly entry: number;
	readonly text: string;
};

export type PageParser<
	TLine extends ChatLine,
	TSpoken extends { readonly entry: number } = TLine,
> = {
	readonly spoken: (
		entries: readonly EntryRecord[],
		agent: ChatAgentLike | undefined,
		elsewhere?: boolean,
	) => { readonly lines: TSpoken[]; readonly elsewhere: boolean };
	readonly lineOf: (line: TSpoken) => TLine;
	readonly beforeFilter?: (line: TLine) => boolean;
};

/** Everything after an entry, oldest first. */
export async function entriesAfter(
	conversation: Conversation,
	after: number,
	context: Context,
) {
	const found: EntryRecord[] = [];
	let cursor;
	do {
		const page = await conversation.entries(
			{ minEntryId: (after + 1) as EntryId, order: "ascending" },
			SCAN,
			cursor,
			context,
		);
		found.push(...page.items);
		cursor = page.next;
	} while (cursor !== undefined);
	return found;
}

/** Whether the agent's last turn up to an entry answers somewhere else. */
export async function answersElsewhere<
	TLine extends ChatLine,
	TSpoken extends { readonly entry: number },
>(
	conversation: Conversation,
	upTo: number | undefined,
	agent: ChatAgentLike | undefined,
	parser: Pick<PageParser<TLine, TSpoken>, "spoken">,
	context: Context,
) {
	if (!agent?.outside) return false;
	const entries: EntryRecord[] = [];
	let cursor;
	for (let scans = 0; scans < MAX_SCANS; scans++) {
		const batch = await conversation.entries(
			{
				...(upTo === undefined ? {} : { maxEntryId: upTo as EntryId }),
				order: "descending",
			},
			SCAN,
			cursor,
			context,
		);
		entries.unshift(...batch.items.toReversed());
		cursor = batch.next;
		const { elsewhere } = parser.spoken(entries, agent, false);
		// The same either way: what started the turn is among them.
		if (
			cursor === undefined ||
			elsewhere === parser.spoken(entries, agent, true).elsewhere
		)
			return elsewhere;
	}
	return false;
}

/** What was surely said here. Where entries start mid-turn, its answers may belong elsewhere. */
function surely<
	TLine extends ChatLine,
	TSpoken extends { readonly entry: number },
>(
	entries: readonly EntryRecord[],
	agent: ChatAgentLike | undefined,
	parser: Pick<PageParser<TLine, TSpoken>, "spoken">,
) {
	const { lines } = parser.spoken(entries, agent);
	if (!agent?.outside) return lines;
	const sure = new Set(
		parser.spoken(entries, agent, true).lines.map(({ entry }) => entry),
	);
	return lines.slice(lines.findLastIndex(({ entry }) => !sure.has(entry)) + 1);
}

/** The last things said before an entry, until `enough`. */
async function linesBefore<
	TLine extends ChatLine,
	TSpoken extends { readonly entry: number },
>(
	conversation: Conversation,
	before: number | undefined,
	enough: (lines: readonly TLine[]) => boolean,
	agent: ChatAgentLike | undefined,
	parser: PageParser<TLine, TSpoken>,
	context: Context,
) {
	const entries: EntryRecord[] = [];
	let cursor;
	for (let scans = 0; scans < MAX_SCANS; scans++) {
		const batch = await conversation.entries(
			{
				...(before === undefined
					? {}
					: { maxEntryId: (before - 1) as EntryId }),
				order: "descending",
			},
			SCAN,
			cursor,
			context,
		);
		entries.unshift(...batch.items.toReversed());
		cursor = batch.next;
		if (cursor === undefined)
			return {
				lines: parser.spoken(entries, agent).lines.map(parser.lineOf),
				more: false,
			};
		const lines = surely(entries, agent, parser).map(parser.lineOf);
		if (enough(lines)) return { lines, more: true };
	}
	return {
		lines: surely(entries, agent, parser).map(parser.lineOf),
		more: true,
	};
}

export async function page<
	TLine extends ChatLine,
	TSpoken extends { readonly entry: number },
>(
	conversation: Conversation,
	before: number | undefined,
	agent: ChatAgentLike | undefined,
	parser: PageParser<TLine, TSpoken>,
	context: Context,
) {
	if (before !== undefined && before <= 1)
		return { lines: [] as TLine[], older: null };
	const { lines, more } = await linesBefore(
		conversation,
		before,
		(found) => found.length > PAGE_LINES,
		agent,
		parser,
		context,
	);
	const kept: TLine[] = [];
	let chars = 0;
	for (const line of lines.toReversed()) {
		const text = cut(line.text, LINE_CHARS);
		if (
			kept.length >= PAGE_LINES ||
			(kept.length && chars + text.length > PAGE_CHARS)
		)
			break;
		chars += text.length;
		kept.unshift({ ...line, text });
	}
	const first = kept[0];
	return {
		lines: kept,
		older: first && (more || kept.length < lines.length) ? first.entry : null,
	};
}

/** The exchange just before a tag: the last answer and what it answered. */
export async function exchangeBefore<
	TLine extends ChatLine,
	TSpoken extends { readonly entry: number },
>(
	conversation: Conversation,
	entry: number,
	agent: ChatAgentLike | undefined,
	parser: PageParser<TLine, TSpoken>,
	context: Context,
) {
	if (entry <= 1) return { before: [] as TLine[], older: null };
	const { lines, more } = await linesBefore(
		conversation,
		entry,
		(found) => found.length > 2,
		agent,
		parser,
		context,
	);
	const visible = parser.beforeFilter
		? lines.filter(parser.beforeFilter)
		: lines;
	const before = visible
		.slice(-2)
		.map((line) => ({ ...line, text: cut(line.text, BEFORE_CHARS) }));
	const cutShort = before.some((line) => line.text.endsWith("… (cut)"));
	return {
		before,
		older: more || lines.length > 2 || cutShort ? entry : null,
	};
}
