// A chat as its people hear it: who said what, without tool calls, thinking or anybody's notes.
import {
	drawnInput,
	inputAuthor,
	inputMentions,
	saidParts,
} from "@earendil-works/pi-roam/v1/harness";
import type { PersonId, ThingId } from "@earendil-works/pi-roam/v1";
import { ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import {
	AssistantEntry,
	type EntryRecord,
} from "@earendil-works/pi-roam/v1/worker";
import {
	GuestMention,
	GuestPost,
	type Line,
	type Posted,
} from "../contract.ts";
import type { ChatAgent } from "../agent.ts";
import { AGENT } from "../tool-copy.ts";

type Part = { readonly type: string; readonly text?: string };
type Mention = { readonly type: string; readonly subject: unknown };

export type Spoken = Line & {
	/** Guests a person tagged in it. */
	tagged: ThingId[];
	person?: PersonId;
	/** The chat's agent or another one, which tags by writing @Name. */
	agent: boolean;
};

function textOf(content: unknown) {
	if (typeof content === "string") return content.trim();
	if (!Array.isArray(content)) return "";
	return (content as readonly Part[])
		.flatMap((part) =>
			part.type === "text"
				? [part.text ?? ""]
				: part.type === "image"
					? ["[image]"]
					: [],
		)
		.join("\n")
		.trim();
}

const tagged = (mentions: readonly Mention[]) =>
	mentions.flatMap(({ type, subject }) =>
		type === GuestMention.name ? [(subject as { guest: ThingId }).guest] : [],
	);

/** The answer that ended a turn. */
function finalAnswer(entry: EntryRecord) {
	if (!AssistantEntry.is(entry)) return;
	const message = entry.model?.[0];
	if (message?.role !== "assistant" || message.stopReason === "toolUse") return;
	if (message.stopReason !== "stop" && message.stopReason !== "length") return;
	return textOf(message.content);
}

/** Said without calling the agent, so what it does next has another reason. */
const isAside = (entry: EntryRecord) =>
	!!(drawnInput(entry)?.data as { aside?: boolean } | null | undefined)?.aside;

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
	if (!author || author.kind === "subagent" || author.kind === "conversation")
		return;
	const post = GuestPost.is(entry)
		? (drawnInput(entry)?.data as unknown as Posted | undefined)
		: undefined;
	const content = entry.model?.[0]?.content;
	const text = post
		? post.text
		: Array.isArray(content)
			? textOf(saidParts(content as readonly Part[], entry))
			: "";
	if (!text) return;
	return {
		...at,
		who: author.name,
		text,
		tagged: tagged(inputMentions(entry)),
		...(author.kind === "person" ? { person: author.person } : {}),
		...(post ? { guest: post.guest } : {}),
		...(post?.quiet ? { quiet: true } : {}),
		agent: author.kind === "agent" || !!post,
	};
}

/**
 * Oldest first. What the agent answers to somewhere else is not said here and left out: `elsewhere` says whether the
 * entries start in the middle of that.
 */
export function spoken(
	entries: readonly EntryRecord[],
	agent: ChatAgent | undefined,
	elsewhere = false,
) {
	const lines: Spoken[] = [];
	for (const entry of entries) {
		if (agent?.outside?.(entry)) {
			elsewhere = true;
			continue;
		}
		const line = spokenBy(entry, agent);
		if (!line) continue;
		if (!line.own && !isAside(entry)) elsewhere = false;
		if (!line.own || !elsewhere) lines.push(line);
	}
	return { lines, elsewhere };
}

export const lineOf = ({
	entry,
	who,
	text,
	guest,
	agent,
	own,
	quiet,
}: Spoken): Line => ({
	entry,
	who,
	text,
	...(guest ? { guest } : {}),
	...(agent ? { agent } : {}),
	...(own ? { own } : {}),
	...(quiet ? { quiet } : {}),
});
