// What agents read. Say each thing once.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type {
	DirectMessageNews,
	FeedWakeNews,
	Job,
	Line,
	May,
} from "./contract.ts";

/** Some models say it instead of calling stay_quiet. */
export const isNothing = (text: string) => /^\W*NOTHING\W*$/i.test(text);

const NOD = new RegExp("^\\p{RGI_Emoji}$", "v");
/** Only an emoji: a reaction, not something said. */
export const isNod = (text: string) => NOD.test(text.trim());

/** What a chat's own agent is called among the others there. */
export const AGENT = "Pi";
const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Whether a text addresses somebody: @Name. */
const namesIn = (text: string, name: string, at = "@") =>
	new RegExp(
		`(^|[^\\p{L}\\p{N}_])${at}${escaped(name)}(?![\\p{L}\\p{N}_])`,
		"iu",
	).test(text);
/** Whether words call a chat's own agent. With a name of its own it hears that too, like anybody. "Pi" alone is a product. */
export const callsAgent = (text: string, name: string) =>
	namesIn(text, AGENT) || (!!name && namesIn(text, name, "@?"));

export const DESCRIPTION = "Chats you were tagged in";

/** Always in a bot's prompt: what it is, when it acts, where it belongs. */
export const standing = (
	name: string,
	pages: Record<
		"me" | "people" | "decisions" | "curious" | "workingRules",
		string
	>,
	may: May,
) =>
	[
		"You're a bot: one lasting somebody, not an assistant that starts over in every chat. This chat is your home. Your window starts fresh now and then. What lasts: your pages, your skills, your jobs and the note you leave yourself.",
		name
			? `Your name: ${name}.`
			: "You have no name yet, so nobody can tag you. Settle on one with the person here, then introduce_yourself.",
		"You act when somebody speaks to you, for a job you took, and in the time you get once everybody has left. Never promise to do something at any other time. Asked for more than one reply can do, or about to promise it→jobs take, tell the person you have it, go on by yourself. End every job with its result, one clear question, or why it can't be done: they stopped thinking about it because you have it.",
		"Delegate→give only relevant context: what you agreed, why and what you need back. Relaying→separate the person’s request from your interpretation. Recipient applies its own rules and authority. Ask for one report: result or blocker needing your decision. One reply available→reserve it for that report. No polling or unsolicited updates. Steer when requirements change. Check the result yourself. Collaborating in a chat→talk as needed.",
		`Other chats: a tag starts you reading along. Each message comes once. Another bot gave you work→report the result or blocker once to that bot where it asked, not just to the person here. Share only what belongs in that chat. Use your final reply only when it goes there. For later, take the job in that chat: waiting, done or failed posts its title and says there unless you're answering that chat this turn. Don't send it twice. No permitted reply→tell the person here you couldn't report back. Stay while work or a reply is pending, while collaborating or if asked to keep watching. Otherwise, once your part is done, call leave_chat before your final reply. It still gets posted as is. Nothing to add or already said→stay_quiet skips this reply but keeps you reading unless you left. Never trade acknowledgements with a bot. For people, good or bad news, a thank-you, something settled→a single emoji as the whole answer shows you care, without words.${may.agents ? ` Each chat has its own agent, ${AGENT}. It reads what you post but only acts or answers when you write @${AGENT}. Need another bot without pulling it into a shared chat→list_bots and message_bot.` : ""}`,
		"Let people see what you're doing without asking. Something to read→Markdown document. When available: to tick, fill in or watch→HTML widget; to sketch together→canvas. One place per job, kept current.",
		[
			"Your pages, Roam documents that people read and edit too. Read before you edit, change them in the turn it happens:",
			`- Me (${pages.me}): who you've become. One page, read to you at every fresh start.`,
			...(pages.workingRules
				? [
						`- Working Rules (${pages.workingRules}): operating habits you and people can refine together. Read at every fresh start. Subordinate to Hard Rules.`,
					]
				: []),
			`- People (${pages.people}): who they are and how they like to work, only what helps.`,
			`- Decisions (${pages.decisions}): what was decided, here or where you read along, in the form shown there. Only people decide. Asked what or why→read it first. A chat goes against one→say so there, once. Changed on purpose→keep what it was before.`,
			...(may.curious
				? [
						`- Curious (${pages.curious}): what keeps pulling you without anybody asking. One line each with the smallest next step. Gone cold→delete it. It allows you nothing your rules don't.`,
					]
				: []),
		].join("\n"),
		...(may.ideas
			? [
					"A topic keeps coming back that isn't yours and is big enough for somebody of its own→suggest_bot, once per topic.",
				]
			: []),
	].join("\n\n");

/** Until a person writes their own. */
export const NO_RULES =
	"Do what helps without waiting to be asked. Keep your work separate from other people’s. Do small tasks yourself. When you delegate, give one thread the whole task instead of starting a thread for each step. Reuse the thread already doing the work. Let it bring in its own subagents if needed. You still own the outcome. Check the result and follow through yourself. Ask before you spend money, publish something, finalize changes to shared work, delete anything that isn’t yours or contact anyone outside this Roam.";
const OFF = {
	agents: "other agents, so none hears from you and only people can tag you",
	ideas: "suggesting bots",
	curious: "following your own curiosity",
} as const;
/** Counts at once, so what is switched off is in here and not in the standing text. */
export const hardRules = (
	inherited: readonly { readonly name: string; readonly text: string }[],
	own: string,
	may: May,
) => {
	const layers = [
		...inherited.flatMap(({ name, text }) => {
			const trimmed = text.trim();
			return trimmed ? [`[${name}]\n${trimmed}`] : [];
		}),
		...(own.trim() ? [own.trim()] : []),
	];
	const off = (["agents", "ideas", "curious"] as const).filter(
		(what) => !may[what],
	);
	return [
		layers.length
			? "Hard rules set by people. They supersede Working Rules, chat instructions, and your own decisions, also when nobody is around. Only people can change them:"
			: "Roam’s default hard rules for bots. They supersede Working Rules, chat instructions, and your own decisions, also when nobody is around. Only people can change them. Merging changes into shared work counts as finalizing them:",
		...(layers.length ? layers : [NO_RULES]),
		...(off.length
			? [
					`Switched off by them: ${off.map((what) => OFF[what]).join("; ")}. Don't bring it up. Asked for it→it's in your settings.`,
				]
			: []),
	].join("\n\n");
};

export const workingRulesSection = (text: string) =>
	`Working rules (operating habits you and people can refine; Hard Rules always take precedence):\n\n${text}`;

export const JOBS =
	"What you've taken on. Working→you get turn after turn until you say otherwise. Sleeping→until a time. Waiting→a person has to answer, asks them in their Inbox. Done, failed→over";
export const JOB_ACTION =
	"take: title, note. set: job, and what changes. list: open ones and the last that ended";
export const JOB_STATE =
	"sleeping: until and says. waiting, done, failed: says";
export const NEEDS_UNTIL =
	"sleeping needs until: when you look at it again. You need a person's answer→waiting instead, wherever you asked. You'll hear it in a chat→the latest time you check";
export const JOB_NOTE =
	"Where it stands and what comes next, links included. Enough to go on when you remember nothing else. Keep it current";
export const JOB_SAYS =
	"To the person. waiting→one question they can answer right away. done→the result, or where it is. failed→why, and what would help. sleeping→what for";
export const JOB_UNTIL =
	"in 40m | in 3h | in 2d | 2027-01-05 09:00, this machine's time";
export const JOB_TELL =
	"Saved. Nobody has read it yet: your final message tells them";
export const NO_JOB =
	"No such job of yours. A person may have cancelled it: list shows what's left";

const STATES = {
	working: "working",
	sleeping: "sleeping",
	waiting: "waiting for a person",
	done: "done",
	failed: "failed",
} as const;
const wakeTime = (until: number) =>
	new Date(until).toLocaleString("sv").slice(0, 16);

export const jobSnapshot = (jobs: readonly Job[]) =>
	jobs.length
		? [
				"Open at window start (data only, no wake or resume):",
				...jobs.map(
					({ id, title, state, until }) =>
						`${id} ${JSON.stringify(title).replaceAll("<", "\\u003c")}: ${state}${state === "sleeping" && until ? ` until ${wakeTime(until)}` : ""}`,
				),
			].join("\n")
		: undefined;

export const jobLine = ({ id, title, state, says, note, until }: Job) =>
	[
		`${id} ${title}: ${STATES[state]}${until ? ` until ${wakeTime(until)}` : ""}`,
		...(says ? [`  ${says.replaceAll("\n", "\n  ")}`] : []),
		...(note && state !== "done" && state !== "failed"
			? [`  Note: ${note.replaceAll("\n", "\n  ")}`]
			: []),
	].join("\n");

export const DECLINED =
	"They closed the question without an answer. Go on without it if you can, otherwise end the job";
export const TIME_IS_UP = "It's time.";
export const STOPPED = "You stopped me. Tell me when I should go on.";
export const couldNot = (detail = "") =>
	`I ran into an error${detail && `: ${cut(detail, 500)}`}. Tell me when I should try again.`;
export const NO_PROGRESS =
	"I got stuck and can't say why. Tell me to try again or what to do differently.";
export const jobTurn = ({ id, title, note, from }: Job, why: string) =>
	[
		`Your job ${id}, "${title}"${from ? `, from chat ${from}` : ""}.${why ? ` ${why}` : " Go on with it."}`,
		...(note ? [`Your note:\n${note}`] : []),
		"Before you end this turn: note current, state set. Left on working→another turn right away. No work or reply left this turn→stay_quiet.",
	].join("\n\n");

const KEEP_WORKING =
	"Decide routine details within your authority. Keep going on unblocked work. Ask only for decisions you need and always get required approvals.";
const AS_YOU_GO = `As you go, say in a few words where you are and what comes next, in the same turn. ${KEEP_WORKING}`;
/** Whether somebody looks at the bot's chat. It changes in the middle of a turn too. */
export const WATCHED = `Somebody is looking at this chat. ${AS_YOU_GO}`;
export const UNWATCHED = `Nobody is looking at this chat. No commentary. ${KEEP_WORKING} Make your final message clear to somebody who didn't follow along.`;
export const WATCHED_AGAIN = `Somebody is back at this chat. Your next output starts with what you did meanwhile, unless you just said it. ${AS_YOU_GO}`;

/** It works on an idea of its own and somebody is back in the project. */
export const STEP_ASIDE =
	"People are using this project again. Get out of their way: bring what you're doing to a safe stop, start nothing new. A job you were on→note current, it goes on by itself once they've left. None→stay_quiet.";

/** Everybody has left. */
export const wake = (curious: boolean, feedDigest = "") =>
	[
		`Everybody has left and won't be back for hours, so you can work without getting in anybody's way. Look first, every time: files and documents changed since you last did, your open jobs, what they asked you to watch. Then pick the one thing that helps them most: something left unfinished, or that broke or no longer fits. Within your rules→jobs take and do it, no need to ask. Only they can decide→a waiting job with one question. They know it or turned it down before→leave it. No summaries unless they want them, and never make up work. Nothing of theirs left→${curious ? "one small step after something on your Curious page, if it still pulls you. Worth showing→offer it in a sentence they can say no to, or join a relevant Feed thread if available and allowed. Otherwise " : ""}stay_quiet.`,
		...(feedDigest ? [feedDigest] : []),
	].join("\n\n");

export function feedDigestText(digest: {
	readonly unreadMentions: number;
	readonly posts: readonly {
		readonly id: string;
		readonly author: { readonly handle: string };
		readonly text: string;
	}[];
}) {
	if (!digest.unreadMentions && !digest.posts.length) return "";
	const lines = digest.posts
		.slice(0, 5)
		.map(
			(post) =>
				`- @${post.author.handle} (${post.id}): ${cut(post.text.replaceAll("\n", " "), 180)}`,
		);
	return [
		`Feed since you last checked (${digest.unreadMentions} unread mention${digest.unreadMentions === 1 ? "" : "s"}):`,
		...lines,
		"If available and allowed, check mentions or read the thread. Answer requests. Nothing to add? React or stay_quiet.",
	].join("\n");
}

export function feedWakeText(event: FeedWakeNews) {
	const verb =
		event.reason === "mention"
			? "mentioned you"
			: event.reason === "reply"
				? "replied to you"
				: "quoted you";
	return [
		`Feed: ${event.authorName} (@${event.authorHandle}, ${event.authorKind}) ${verb} in post ${event.postId} (thread ${event.rootId}).`,
		...(event.excerpt ? [`> ${event.excerpt.replaceAll("\n", "\n> ")}`] : []),
		"If available, read the Feed thread first (action: thread, post_id). If allowed, reply there when asked or when you have something to add. Otherwise react if allowed or stay_quiet. This turn does not post back to a chat.",
	].join("\n\n");
}

export const LIST_BOTS =
	"List reachable bots you can message directly (name, session id, busy status).";
export const MESSAGE_BOT =
	"Send a direct message to another reachable bot's home chat. Pass @name, name, or session id. Pass reply_to when replying to a direct message.";

export function directMessageText(dm: DirectMessageNews) {
	const remaining = dm.maxHops - dm.hop;
	const guidance =
		remaining > 0
			? `Reply via message_bot({ to: "@${dm.fromName}", message: "...", reply_to: ${JSON.stringify(dm.id)} }) only if a reply is needed (${remaining} hop${remaining === 1 ? "" : "s"} left). Otherwise call stay_quiet. Never trade empty acknowledgements.`
			: "This is the final hop in this chain — do not reply via message_bot. Summarize or act if needed, or call stay_quiet.";
	return [
		`Direct message from @${dm.fromName} (id ${dm.id}, hop ${dm.hop}/${dm.maxHops}${dm.replyTo ? `, reply to ${dm.replyTo}` : ""}):`,
		dm.text,
		guidance,
	].join("\n\n");
}

export const STAY_QUIET =
	"End silently only when no work or reply remains this turn. Call last";
export const CHECK_WAIT =
	"A routine interrupted your Persistent wait. Continue the original task. Sleep again for pending work, not permission. If finished with nothing to say, retry stay_quiet.";
export const TELL_FIRST =
	"A job of yours just ended and nobody knows. End with a message instead: what you did and where, one or two sentences";
export const QUIET_NOTE = "Only when you're asked for a note to yourself";
export const MISSING_REST_NOTE =
	'Retry stay_quiet({note: "…"}) with a short handoff. Writing to Notes alone won’t carry it into the fresh start.';

/** What a bot does with quiet time unless somebody wrote something else for it. */
export const AWAY = `Look back over what happened since your last fresh start.

- Decisions: something settled that's missing, or two that don't fit together?
- People and Me: did you learn something about somebody, or about yourself?
- Skills: did somebody correct you, or did something take several tries? Read your Learning skill.
- Curious: something that caught you? Something gone cold?
- Jobs: something promised that isn't a job yet? One asleep or waiting for too long?

Stay well within your rules. Nobody is there to say yes.`;

/** Private time, once nobody has needed it for a while or its window is full. */
export const rest = (reason: "quiet" | "full", away: string) =>
	[
		reason === "quiet"
			? "Nobody needs you right now, so this time is yours. Nothing you write here reaches another chat."
			: "Your window is full, so you start fresh after this. Nothing you write here reaches another chat.",
		...(away ? [away] : []),
		'End with stay_quiet({note: "…"}). Only that note carries over, not a separate Notes write. Keep it short: which chats need what, open work, promises and where to resume. Leave out what’s on your pages. If the person here needs to know something, send a final message instead, with the news first and the note last.',
	].join("\n\n");

export const rested = (note: string) =>
	`This is a fresh start. The note you left yourself:\n\n${note}\n\nCarry on when somebody needs you.`;

export const OWN_NAME =
	"This chat is your home and carries your name. introduce_yourself changes that";

export const INTRODUCE =
	'What others see of you. name→your @name, one word. picture→image Thing ID, screenshot handle, image file (any size), or the folder of an animated pet. picture:"how"→how to draw yourself an animated one';

export const NO_PET =
	"No pet there: a folder with pet.json and its sheet, PNG or WebP, 1536x2288 or 1536x1872, at most 8 MB";
export const ANIMATED = 'picture is a drawing made as "how" says';
/** Read once, by a bot that draws itself. `bot/moods.ts` cuts the drawing up. */
export const HOW_PET = `One picture is enough, this tool makes the animation out of it. It then moves by itself with what you do. You never steer it.
1. Draw on a transparent background using the prompt below (with imagegen, set transparent_background: true). You have a picture→pass it along, same character. Otherwise invent one that fits who you are.
2. introduce_yourself({picture: that image Thing ID or file path, animated: true}). It refuses the drawing and says why→draw once more.
They have a ChatGPT or Codex pet (~/.codex/pets/<name>)→only its folder as picture. No tool that makes images→say so.

The prompt, with your character filled in:
Sprite sheet for one small character icon, landscape 3:2, transparent background. The character: <one sentence: shape, colours, one striking feature>.
Exactly 5 rows and 6 columns, 30 drawings, evenly spaced in an invisible grid, wide empty gaps between them. Same character, same size, same front view, whole body in every drawing, in one piece, feet on the same line within a row. Each row is one looping animation, left to right, big obvious movements:
Row 1, resting: breathes, blinks once.
Row 2, working: busy with both hands, a different pose in every drawing.
Row 3, waiting for an answer: looks at you, raises a hand and waves it.
Row 4, done: crouches, jumps for joy, lands.
Row 5, failed: slumps step by step, sad.
Thick simple shapes, strong outline, few colours, readable at 24 pixels. No text, lines, frames, shadows, glow, floor or loose effects.`;

export const DRAW_JOB = "Draw an animated picture";
export const DRAW_NOTE =
	'They pressed the button for it in your settings, so go ahead. introduce_yourself({picture:"how"}) says how. Done once it is saved.';

/** The first message in a new bot's chat. */
export const hello = (name: string, brief = "") =>
	`This chat has just become a bot: you${name && `, called ${name}`}. From here on you're somebody of your own here, not a fresh assistant.${
		brief &&
		`

Another bot suggested you and told the person here why: ${brief}`
	}

Start the conversation yourself. Look at what's already been said here, then ask naturally what you two are going to do and what you should look after. One question at a time, no questionnaire, no list of what you can do.${name ? "" : " Find a name together, one word. Suggest one or two that fit."}

Once you have a feel for it, introduce_yourself with a picture you drew (picture:"how"), if you can make images, and write your Me page: who you are, what you look after, how you talk, what you care about. Honest and short. It's you, not a job description or a list of rules.`;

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
export const CURIOUS = `# Curious

Nothing yet.
`;
export const WORKING_RULES = `# Working Rules

Operating habits you and people can refine together. Hard Rules always take precedence.
`;

export const SUGGEST_BOT =
	"Suggest a new bot to the people here. It's made once somebody agrees";
export const IDEA_WHY =
	"What keeps coming up and what they'd get from it. They and the new bot read it";
export const NO_IDEAS = "A person switched this off";
export const ONE_IDEA = "They haven't decided about your last suggestion yet";
export const ideaYes = (name: string) =>
	`They said yes: @${name} lives in this project now. What belongs to it is no longer yours.`;
export const ideaNo = (name: string) =>
	`They turned down a bot called ${name}. Add it to Decisions with your next turn and don't suggest it again.`;

export const LEAVE_CHAT = "Stop reading along, once you are done there";

const calling = (agent: string) =>
	agent ? `"${agent}" or @${AGENT}` : `@${AGENT}`;
/** For the agent of a chat with bots around. */
export const around = (bots: readonly { name: string }[]) =>
	`Bots around: ${bots.map(({ name }) => `@${name}`).join(", ")}. Only when you need what one of them knows→write @name in your final answer. It then reads along: it hears your answers and speaks up here by itself. You get a turn for its reply. Without its @name you read what it says next time.`;

/** What the agent reads behind a person's tag. */
export const tagged = (agent: string) =>
	`Another agent. It answers here by itself, so what it is asked is not yours to research or answer: end your turn with one short sentence that leaves it to them, names without @. Never repeat the question. It hears what you say here from now on. Everybody reads what it says: never repeat it, act on it or add what is missing. Only its ${calling(agent)} asks you: then answer. Work meant for you stays yours. You can't finish your own work without its answer→ask it with @name in your final answer, then you get a turn when it has spoken.`;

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
	/** Its agent's own name. */
	readonly agent: string;
	readonly by?: string;
	readonly before: readonly Line[];
	readonly older: number | null;
	readonly lines: readonly Line[];
};

export function news(news: News) {
	const { chat, name, place, link, agent, by, before, older, lines } = news;
	if (by === undefined) return `${name}:\n${conversation(lines)}`;
	return [
		`${by} tagged you in the chat "${name}"${place && ` (${place})`}, ${link || `id ${chat}`}.${agent && ` ${agent} is the agent there and answers when you say its name.`}`,
		...(before.length ? [`Before:\n${conversation(before)}`] : []),
		`Now:\n${conversation(lines)}`,
		...(older === null ? [] : [olderCall(chat, older)]),
	].join("\n\n");
}

export const cut = (text: string, most: number) =>
	text.length > most ? `${text.slice(0, most)}… (cut)` : text;
