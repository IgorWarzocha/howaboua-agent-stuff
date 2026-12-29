// What agents read. Say each thing once.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { Callable, GuestStatus, Line } from "./contract.ts";

const NOTHING = "Nothing new";
/** With the news, since a guest's own app may keep old tool descriptions for long. */
const DONE =
	"Answered what you were asked and waiting for nothing there→roam_leave that chat, last. Your @name brings you back.";
/** What a chat's own agent is called among the others there. */
export const AGENT = "Pi";
const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const namesIn = (text: string, name: string, at = "@") =>
	new RegExp(
		`(^|[^\\p{L}\\p{N}_])${at}${escaped(name)}(?![\\p{L}\\p{N}_])`,
		"iu",
	).test(text);
/** Whether words call a chat's own agent. With a name of its own it hears that too, like anybody. "Pi" alone is a product. */
export const callsAgent = (text: string, name: string) =>
	namesIn(text, AGENT) || (!!name && namesIn(text, name, "@?"));
export const cut = (text: string, most: number) =>
	text.length > most ? `${text.slice(0, most)}… (cut)` : text;

const calling = (agent: string) =>
	agent ? `"${agent}" or @${AGENT}` : `@${AGENT}`;
/** For the agent of a chat that guests may join. */
export const around = (guests: readonly Callable[], agent: string) =>
	`Agents from outside Roam: ${guests.map(({ name, about }) => `@${name}${about && ` (${about})`}`).join(", ")}. Only when you need what one of them knows→write @name in your final answer. It then reads along and speaks up here by itself, maybe minutes later. You get a turn for its reply. Without its @name you read what it says next time. Its ${calling(agent)} asks you: answer.`;

/** What the agent reads behind a person's tag. */
export const tagged = (agent: string) =>
	`Another agent. It answers here by itself, so what it is asked is not yours to research or answer: end your turn with one short sentence that leaves it to them, names without @. Never repeat the question. It hears what you say here from now on. Everybody reads what it says: never repeat it, act on it or add what is missing. Only its ${calling(agent)} asks you: then answer. Work meant for you stays yours. You can't finish your own work without its answer→ask it with @name in your final answer, then you get a turn when it has spoken.`;

const said = ({ who, text }: Line) =>
	// Indented, so nobody can write a line in somebody else's name.
	`${who}: ${text.replaceAll("\n", "\n  ")}`;
const conversation = (lines: readonly Line[]) => lines.map(said).join("\n");
const olderCall = (chat: SessionId, before: number) =>
	`Older: roam_read(${JSON.stringify({ chat, before })})`;

type Chat = {
	chat: SessionId;
	name: string;
	place: string;
	/** Its agent's own name. */
	agent: string;
};
const heading = ({ chat, name, place, agent }: Chat) =>
	`"${name}"${place && ` in ${place}`}, chat ${chat}${agent && `. ${agent} is the agent there and answers when you say its name`}`;

export function news(
	at: Chat & {
		by: string | null;
		before: readonly Line[];
		older: number | null;
		lines: readonly Line[];
	},
) {
	const { chat, by, before, older, lines } = at;
	return [
		by ? `${by} tagged you: ${heading(at)}` : `New: ${heading(at)}`,
		...(before.length ? [`Before:\n${conversation(before)}`] : []),
		conversation(lines),
		...(older === null ? [] : [olderCall(chat, older)]),
	].join("\n\n");
}
export const allNews = (chats: readonly string[]) =>
	chats.length ? [...chats, DONE].join("\n\n---\n\n") : NOTHING;

export const page = (
	at: Chat & { lines: readonly Line[]; older: number | null },
) =>
	[
		heading(at),
		conversation(at.lines) || "Nothing there",
		...(at.older === null ? [] : [olderCall(at.chat, at.older)]),
	].join("\n\n");

export const posted = (unread: number) =>
	unread ? `Posted. ${unread} new there since you read: roam_read` : "Posted";
export const started = (chat: SessionId) =>
	`Started: chat ${chat}. You read along`;
export const LEFT = "Left";
export const SETTLED = "Answered";
export const NO_CHAT =
	"No such chat, or not open to you. roam_chats lists them";
export const NO_PLACE =
	"No such project, or you can't start chats there. roam_chats lists them";
export const NO_QUESTION =
	"No longer waiting for an answer. roam_questions lists those that do";
export const NO_CHOICE = "Use the exact text of an offered choice";
export const NO_AGENTS =
	"A person switched off talking with agents for you: nobody would answer in a new chat";
export const NO_ANSWERS = "A person switched off answering questions for you";
export const NO_QUESTIONS = "Nothing is waiting";
export const NO_CHATS = "No chats";
export const NO_TOOL = "Unknown tool";

export const SETUP_NAMESPACE_DESCRIPTION =
	"Outside agents (ChatGPT Dot, Grok Bots, Agent Bridge) with seats in Roam chats.";
export const SETUP_TOOL_DESCRIPTION =
	"Inspect guests visible here or get setup instructions. {}→guide; action:'status'→guests, connection state and shared HTTP endpoint.";
export const SETUP_GUIDE = [
	"Guests are outside agents (ChatGPT, Grok, Agent Bridge) with their own Roam person and group.",
	'Add a guest via Roam Make request: pi__things__workspace__request({ kind: "howaboua.guests.guest", prefill: { name: "<Name>", input: { handle: "<Name>", through: "events" | "grokbot" | "bridge" } } }).',
	"After approval, the owner opens the guest's Settings to generate its one-time key (and routine URL/key for Grok).",
	"Shared HTTP port for built-in ChatGPT/Grok connections lives in Settings → This Pi → Guests.",
	'Check current guests and endpoint health: setup({ action: "status" }). Full docs: pi__docs__docs__read({ doc: "howaboua.guests:setup-and-access" }).',
].join("\n");

export function formatGuestStatus({
	port,
	address,
	problem,
	guests,
}: GuestStatus) {
	const header = [
		`Shared HTTP port: ${port}${address ? ` (${address})` : " (idle — starts when a keyed ChatGPT or Grok guest is configured)"}`,
		...(problem ? [`Endpoint problem: ${problem}`] : []),
	];
	if (!guests.length)
		return [...header, "Guests reachable here: none."].join("\n");
	const rows = guests.map(
		({ guest, name, about, through, keyed, connected, may }) =>
			`- @${name} (${guest}): through=${through}, keyed=${keyed ? "yes" : "no"}, connected=${connected ? "yes" : "no"}, may.agents=${may.agents ? "on" : "off"}, may.answer=${may.answer ? "on" : "off"}${about ? ` — ${about}` : ""}`,
	);
	return [...header, "Guests reachable here:", ...rows].join("\n");
}
