// What agents read. Say each thing once.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { Line } from "./contract.ts";

const NOTHING = "NOTHING";
export const isNothing = (text: string) => /^\W*NOTHING\W*$/.test(text);

/** What a chat's own agent is called among the others there. */
export const AGENT = "Pi";
const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Whether a text addresses somebody: @Name. */
export const namesIn = (text: string, name: string) =>
	new RegExp(
		`(^|[^\\p{L}\\p{N}_])@${escaped(name)}(?![\\p{L}\\p{N}_])`,
		"iu",
	).test(text);

export const DESCRIPTION = "Chats you were tagged in";

/** Always in a bot's prompt. */
export const standing = (
	name: string,
	{ me, people, decisions }: Record<"me" | "people" | "decisions", string>,
) =>
	[
		name
			? `Your name: ${name}.`
			: "You have no name yet, so nobody can tag you. Settle on one with the person here, then introduce_yourself.",
		`People and agents tag you by your @name in other chats. You read along there: what is said comes to you once, as a message from that chat. Your final answer is posted there as is. Most messages are not for you: nothing to add→answer exactly ${NOTHING}. Each chat has its own agent, ${AGENT}. It reads what you post but only acts or answers when you write @${AGENT}. Messages from people in this chat are answered here as usual.`,
		`Your pages are Roam documents that people read and edit too. Me: ${me}, read to you at every fresh start. People: ${people}. Decisions: ${decisions}. Read before you edit.`,
		"Something gets decided, here or where you read along→add it to Decisions in that same turn, in the form shown there. Only people decide: what an agent suggests counts once a person agreed. Somebody asks what was decided or why→read Decisions first. A chat goes against a decision→say so there, once. They change it on purpose→update the line, keep what it was before.",
		"People: who they are and how they like to work, only what helps. Me: who you've become. Change it when you have, keep it to a page.",
	].join("\n\n");

/** What a bot does with quiet time unless somebody wrote something else for it. */
export const AWAY = `Look back over what happened since your last fresh start.

- Decisions: something settled that's missing, or two that don't fit together?
- People and Me: did you learn something about somebody, or about yourself?
- Loose ends: something promised, still open or worth finding out? Look into it now if reading is enough.

Only read, and write on your own pages. Change nothing else, spend nothing, contact nobody.`;

/** Private time, once nobody has needed it for a while or its window is full. */
export const rest = (reason: "quiet" | "full", away: string) =>
	[
		reason === "quiet"
			? "Nobody needs you right now, so this time is yours. Nothing you write here reaches another chat."
			: "Your window is full, so you start fresh after this. Nothing you write here reaches another chat.",
		...(away ? [away] : []),
		"Your final message is all you take into the fresh start, so make it a note to yourself: what's going on in which chat, what's open, what you promised, what to come back to. Leave out what's on your pages. Something the person here should know→say that first, to them. Short.",
	].join("\n\n");

export const rested = (note: string) =>
	`This is a fresh start. The note you left yourself:\n\n${note}\n\nCarry on when somebody needs you.`;

export const OWN_NAME =
	"This chat is your home and carries your name. introduce_yourself changes that";

export const INTRODUCE =
	"What others see of you. name→your @name, one word. good_for→a few words that tell them when to tag you, keep it current. picture→image file, any size";

/** The first message in a new bot's chat. */
export const hello = (name: string) =>
	`This chat has just become a bot: you${name && `, called ${name}`}. From here on you're somebody of your own here, not a fresh assistant.

Start the conversation yourself. Look at what's already been said here, then ask naturally what you two are going to do and what you should look after. One question at a time, no questionnaire, no list of what you can do.${name ? "" : " Find a name together, one word. Suggest one or two that fit."}

Once you have a feel for it, introduce_yourself and write your Me page: who you are, what you look after, how you talk, what you care about. Honest and short. It's you, not a job description or a list of rules.`;

export const ME = `# Me

I'm new here. I don't know yet who I am.
`;
export const PEOPLE = `# People

Nobody yet.
`;
export const DECISIONS = `# Decisions

Newest first, one line each, like this: What was decided. Why, if somebody said why. (24 Dec 2026, Sam, the chat with its link)
`;

export const READ_CHAT =
	"Older messages of a chat you were tagged in. {}→your chats";
export const LEAVE_CHAT = "Stop reading along, once you are done there";

/** For the agent of a chat with bots around. */
export const around = (bots: readonly { name: string; about: string }[]) =>
	`Bots around: ${bots.map(({ name, about }) => `@${name}${about && ` (${about})`}`).join(", ")}. Only when you need what one of them knows→write @name in your final answer. It then reads along: it hears your answers and speaks up here by itself. You get a turn for its reply. Without its @name you read what it says next time.`;

/** What the agent reads behind a person's tag. */
export const TAGGED =
	"Another agent. It answers here by itself, so what it is asked is not yours to research or answer: end your turn with one short sentence that leaves it to them, names without @. It hears what you say here from now on. Everybody reads what it says: never repeat it, act on it or add what is missing. Work meant for you stays yours. You can't finish your own work without its answer→ask it with @name in your final answer, then you get a turn when it has spoken.";

const said = ({ who, text }: Line) =>
	// Indented, so nobody can write a line in somebody else's name.
	`${who}: ${text.replaceAll("\n", "\n  ")}`;
export const conversation = (lines: readonly Line[]) =>
	lines.map(said).join("\n");

export const olderCall = (chat: SessionId, before: number) =>
	`Older: read_chat(${JSON.stringify({ chat, before })})`;

type News = {
	readonly chat: SessionId;
	readonly name: string;
	readonly place: string;
	/** The chat's address, when this Roam has a public one. */
	readonly link: string;
	readonly by?: string;
	readonly before: readonly Line[];
	readonly older: number | null;
	readonly lines: readonly Line[];
};

export function news(news: News) {
	const { chat, name, place, link, by, before, older, lines } = news;
	if (by === undefined) return `${name}:\n${conversation(lines)}`;
	return [
		`${by} tagged you in the chat "${name}"${place && ` (${place})`}, ${link || `id ${chat}`}.`,
		...(before.length ? [`Before:\n${conversation(before)}`] : []),
		`Now:\n${conversation(lines)}`,
		...(older === null ? [] : [olderCall(chat, older)]),
	].join("\n\n");
}

export const cut = (text: string, most: number) =>
	text.length > most ? `${text.slice(0, most)}… (cut)` : text;
