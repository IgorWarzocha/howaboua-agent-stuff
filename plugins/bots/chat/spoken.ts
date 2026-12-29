// A chat as its people hear it: who said what, without tool calls, thinking or anybody's notes.
import {
	inputAuthor,
	inputMentions,
	saidParts,
} from "@earendil-works/pi-roam/v1/harness";
import type { PersonId, SessionId } from "@earendil-works/pi-roam/v1";
import { ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import type { ChatAgent } from "../agent.ts";
import {
	BotMention,
	DirectMessage,
	FeedWake,
	FromChat,
	JobTurn,
	type Line,
	RestTime,
	WakeUp,
} from "../contract.ts";
import {
	AGENT,
	type ContentPart,
	finalAnswer,
	isAside,
	textOf,
} from "../shared/roam-chat-participation/text.ts";

export { finalAnswer, textOf };

const GUESTS = "howaboua.guests";

type Mention = { readonly type: string; readonly subject: unknown };

export type Spoken = Line & {
	/** Bots a person tagged in it. */
	tagged: SessionId[];
	person?: PersonId;
	/** The chat's agent or another one, which tags by writing @Name. */
	agent: boolean;
};

const tagged = (mentions: readonly Mention[]) =>
	mentions.flatMap(({ type, subject }) =>
		type === BotMention.name
			? [(subject as { session: SessionId }).session]
			: [],
	);

const TURNS = new Set<string>(
	[DirectMessage, FeedWake, FromChat, JobTurn, RestTime, WakeUp].map(
		({ kind }) => kind,
	),
);
/** Written to the bot by this plugin, never said to anybody in this chat. */
const isInternal = (entry: EntryRecord) => TURNS.has(entry.kind);
/** A turn of the bot that nobody typed. What it does then isn't said to anybody in this chat either. */
export const startsTurn = (entry: EntryRecord) =>
	isInternal(entry) && !(FromChat.is(entry) && entry.data.aside);

function spokenBy(
	entry: EntryRecord,
	own: ChatAgent | undefined,
): Spoken | undefined {
	const at = { entry: entry.id as number };
	if (ChatEntry.is(entry)) {
		const { author, said, mentions } = entry.data;
		return {
			...at,
			who: author.name,
			text: said,
			tagged: tagged(mentions),
			person: author.person,
			agent: false,
		};
	}
	const answer = finalAnswer(entry);
	if (answer)
		return {
			...at,
			who: own?.name || AGENT,
			text: answer,
			own: true,
			tagged: [],
			agent: true,
		};
	const author = inputAuthor(entry);
	// Reports of subagents are the agent's own business.
	if (
		!author ||
		isInternal(entry) ||
		author.kind === "subagent" ||
		author.kind === "conversation"
	)
		return;
	const content = entry.model?.[0]?.content;
	const text = Array.isArray(content)
		? textOf(saidParts(content as readonly ContentPart[], entry))
		: "";
	if (!text) return;
	return {
		...at,
		who: author.name,
		text,
		tagged: tagged(inputMentions(entry)),
		...(author.kind === "person" ? { person: author.person } : {}),
		...(author.kind === "agent" ? { bot: author.session } : {}),
		// A guest from outside Roam calls bots in like any agent. The Guests plugin doesn't have to be there.
		agent:
			author.kind === "agent" ||
			(author.kind === "plugin" && author.plugin === GUESTS),
	};
}

/** A note or a look at the clock may come between telling somebody and summing up. */
const CLOSING_MS = 60_000;
const closing = (
	{ first, last }: { first: number; last: number },
	answer: number,
) => Math.min(last, Math.max(first, answer - CLOSING_MS));

/**
 * Oldest first. What the agent answers to somewhere else is left out, such as a bot's answers to other chats: `elsewhere`
 * says whether the entries start in the middle of one.
 */
function spoken(
	entries: readonly EntryRecord[],
	agent: ChatAgent | undefined,
	elsewhere = false,
) {
	const lines: Spoken[] = [];
	/** When its first and last step since its answer before began. */
	let steps: { first: number; last: number } | undefined;
	for (const entry of entries) {
		const message = entry.model?.[0];
		if (message?.role === "assistant" && message.stopReason === "toolUse")
			steps = {
				first: steps?.first ?? message.timestamp,
				last: message.timestamp,
			};
		if (agent?.outside?.(entry)) {
			elsewhere = true;
			continue;
		}
		if (startsTurn(entry)) elsewhere = true;
		const line = spokenBy(entry, agent);
		if (!line) continue;
		// Chat-only messages appear during a turn without changing who gets its answer.
		if (!line.own && !ChatEntry.is(entry) && !isAside(entry)) elsewhere = false;
		if (!line.own) lines.push(line);
		else if (!elsewhere)
			lines.push(
				steps && message
					? { ...line, since: closing(steps, message.timestamp) }
					: line,
			);
		if (line.own) steps = undefined;
	}
	return { lines, elsewhere };
}

const lineOf = ({ entry, who, text, bot, own, since }: Spoken): Line => ({
	entry,
	who,
	text,
	...(bot ? { bot } : {}),
	...(own ? { own } : {}),
	...(since === undefined ? {} : { since }),
});

export const botParser = { spoken, lineOf };
