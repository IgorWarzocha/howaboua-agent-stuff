import {
	admin,
	arr,
	bool,
	bytes,
	editor,
	int,
	method,
	nul,
	nullable,
	obj,
	oneOf,
	opt,
	PersonId,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	ThingId,
	unknown,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { AgentTools, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { DocumentId } from "@earendil-works/pi-roam/v1/markdown-documents";
import { defineMentionType } from "@earendil-works/pi-roam/v1/mentions";
import { messages } from "./messages.ts";
import { botsPlugin } from "./plugin.ts";
import { AdoptPage } from "./shared/roam-resident/page-contract.ts";
import { PluginSettings } from "./shared/roam-settings-group/group.ts";

/** One word, so "@Name" in an answer names exactly one bot. Empty until it has one. */
export const BotName = str({ max: 32, pattern: "^[^\\s@]*$" });
/** Legacy wire and storage slot. Ignore on input and send empty. */
export const About = str({ max: 80 });
export const Why = str({ min: 1, max: 1_000 });
/** A small picture as a data URL, or which animated one (`pet.ts`). Empty for none. */
export const Face = str({ max: 40_000 });
export const FACE_SIZE = 96;

export const PAGES = [
	"me",
	"people",
	"decisions",
	"curious",
	"workingRules",
] as const;
const PagesV8 = obj({
	me: DocumentId,
	people: DocumentId,
	decisions: DocumentId,
	/** What it would like to know or try, asked for by nobody. */
	curious: DocumentId,
});
const Pages = obj({
	me: DocumentId,
	people: DocumentId,
	decisions: DocumentId,
	/** What it would like to know or try, asked for by nobody. */
	curious: DocumentId,
	/** Operating habits the bot and people can refine together. Subordinate to hard rules. */
	workingRules: DocumentId,
});

/** When people usually use the project, as a person says it. `to` before `from` is the next day. */
export const Hours = obj({
	days: oneOf("weekdays", "weekends", "everyDay"),
	from: int({ min: 0, max: 23 }),
	to: int({ min: 0, max: 23 }),
});
export type Hours = Static<typeof Hours>;

/** What it does with its time once nobody has needed it for a while. */
export const Rest = obj({
	/** Tokens a window may hold before it starts fresh. */
	freshAt: int({ min: 16_000, max: 1_000_000 }),
	/** It also does the things in `prompt`, or the usual ones when that is empty. */
	away: bool(),
	prompt: str({ max: 8_000 }),
	/** It also works by itself once people have left. */
	wakes: bool(),
	/** What it starts out with until it knows better. Null: it finds out. */
	hours: nullable(Hours),
});
export type Rest = Static<typeof Rest>;
export const REST: Rest = {
	freshAt: 128_000,
	away: true,
	prompt: "",
	wakes: true,
	hours: null,
};

/** What a bot may do when it finds it useful. Switched off by a person, it can't, whatever it is told. */
export const May = obj({
	/** Agents hear from it, tag it and are woken by it. */
	agents: bool(),
	/** Suggest new bots. */
	ideas: bool(),
	/** Follow its own curiosity when nobody has work for it. */
	curious: bool(),
});
export type May = Static<typeof May>;
export const MAY: May = { agents: true, ideas: true, curious: true };

/** What a person allows and forbids. The bot reads it and can't change it. */
export const Rules = str({ max: 8_000 });

/** Place-inheritable hard rules for bots. Human-locked; stacks cumulatively outermost to innermost. */
export const BotRulesKind = botsPlugin.thing("rules", {
	implements: PluginSettings,
	version: 1,
	make: { atLeast: editor, for: "people" },
	placeAtLeast: { people: editor, agents: admin },
	state: { rules: Rules },
	methods: {
		setRules: method(obj({ rules: Rules }), nul()),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["rules"],
			atLeast: viewer,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: ["read", "setRules"],
			atLeast: editor,
		},
	},
	input: obj({ rules: opt(Rules) }),
});

/** Makes the chat it sits in a bot (v8 base retained for evolution compatibility). */
const BotKindV8 = botsPlugin.thing("resident", {
	implements: AgentTools,
	version: 8,
	make: { atLeast: editor, for: "people" },
	override: true,
	state: {
		handle: BotName,
		about: About,
		face: Face,
		pages: PagesV8,
		rest: Rest,
		rules: Rules,
		sharedRules: Rules,
		may: May,
	},
	methods: {
		introduce: method(
			obj({ handle: opt(BotName), about: opt(About), face: opt(Face) }),
			nul(),
		),
		setRest: method(Rest, nul()),
		setRules: method(obj({ rules: Rules }), nul()),
		setMay: method(May, nul()),
	},
	ticks: {
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: [
				"handle",
				"about",
				"pages",
				"rest",
				"rules",
				"sharedRules",
				"may",
				"introduce",
			],
			atLeast: viewer,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: [
				"handle",
				"about",
				"face",
				"pages",
				"rest",
				"rules",
				"may",
				"introduce",
				"setMay",
				"setRest",
				"setRules",
			],
			atLeast: editor,
		},
	},
	/** `idea`: why another bot suggested this one. */
	input: obj({ handle: BotName, about: opt(About), idea: opt(Why) }),
});

/** Makes the chat it sits in a bot (v9: adds Working Rules page, drops sharedRules in favor of BotRulesKind). */
const BotKindV9 = BotKindV8.evolve((e) =>
	e
		.state("pages", Pages)
		.removeState("sharedRules")
		.changeTick("use", {
			gives: ["handle", "about", "pages", "rest", "rules", "may", "introduce"],
		}),
);

export const BotKind = BotKindV9.evolve((e) =>
	e.addMethod("adoptPage", AdoptPage, nul()).changeTick("configure", {
		gives: [
			"handle",
			"about",
			"face",
			"pages",
			"rest",
			"rules",
			"may",
			"introduce",
			"setMay",
			"setRest",
			"setRules",
			"adoptPage",
		],
	}),
);

export const Bot = obj({ session: SessionId, name: str(), about: str() });
export type Bot = Static<typeof Bot>;
export const PeerBot = obj({
	session: SessionId,
	name: str(),
	about: str(),
	busy: bool(),
});
export type PeerBot = Static<typeof PeerBot>;
const FacedBot = obj({
	session: SessionId,
	name: str(),
	about: str(),
	face: str(),
});
export type FacedBot = Static<typeof FacedBot>;

export const BotMention = defineMentionType(
	botsPlugin.id("bot"),
	obj({ session: SessionId }),
);

/** Something said in a chat. `entry` is its place there. */
export const Line = obj({
	entry: int(),
	who: str(),
	text: str(),
	/** The bot that said it, so it isn't told its own words. */
	bot: opt(SessionId),
	/** The chat's own agent said it, which ends an exchange. */
	own: opt(bool()),
	/** When it began to wind up before that answer, in ms. */
	since: opt(int()),
});
export type Line = Static<typeof Line>;

/** Somebody named a bot. `by` is null when an agent did. */
export const Tag = obj({
	entry: int(),
	bot: SessionId,
	by: nullable(PersonId),
	who: str(),
	/** The exchange before it. */
	before: arr(Line),
	/** There is more before this entry. */
	older: nullable(int()),
});
export type Tag = Static<typeof Tag>;

/** What a bot is told from a chat, as its own conversation keeps it. */
export type ChatNews = {
	request: string;
	chat: SessionId;
	name: string;
	/** Who tagged it. Only the first time. */
	by?: string;
	before?: Line[];
	lines: Line[];
	/** The chat's agent had just written the bot the same itself, so no turn began with it. */
	aside?: boolean;
};
export const FromChat = botsPlugin.entry<ChatNews>("from-chat");

/** Something that happened on the Feed involving this bot. */
export const FeedWakeData = obj({
	id: str(),
	reason: oneOf("mention", "reply", "quote"),
	postId: str(),
	rootId: str(),
	authorId: str(),
	authorName: str(),
	authorHandle: str(),
	authorKind: oneOf("person", "bot", "guest", "session", "routine", "github"),
	excerpt: str(),
	workspace: nullable(str()),
	depth: int(),
	createdAt: int(),
});
export type FeedWakeNews = Static<typeof FeedWakeData>;
export const FeedWake = botsPlugin.entry<FeedWakeNews>("feed-wake");

/** A direct message from one bot to another, delivered into the recipient's home chat. */
export const DirectMessageData = obj({
	id: str(),
	from: SessionId,
	fromName: str(),
	to: SessionId,
	toName: str(),
	text: str({ min: 1, max: 4_000 }),
	replyTo: nullable(str()),
	hop: int({ min: 1 }),
	maxHops: int({ min: 1 }),
	at: int(),
});
export type DirectMessageNews = Static<typeof DirectMessageData>;
export const DirectMessage =
	botsPlugin.entry<DirectMessageNews>("direct-message");

export const DirectMessageReceipt = obj({
	id: str(),
	to: str(),
	session: SessionId,
	hop: int({ min: 1 }),
	maxHops: int({ min: 1 }),
});
export type DirectMessageReceipt = Static<typeof DirectMessageReceipt>;

/** The first message in a new bot's chat. */
export const Welcome = botsPlugin.entry<Record<string, never>>("welcome");

/** The bot woke up by itself. */
export const WakeUp = botsPlugin.entry<Record<string, never>>("wake-up");

/** The bot has time for itself, in its own chat. `full`: only to start fresh. */
export const RestTime = botsPlugin.entry<{ reason: "quiet" | "full" }>("rest");

/**
 * `working`: it goes on by itself. `sleeping`: until a time. `waiting`: for a person.
 * The last two are how every job ends.
 */
export const JobState = oneOf(
	"working",
	"sleeping",
	"waiting",
	"done",
	"failed",
);
export type JobState = Static<typeof JobState>;
/** Something a bot took on. It stays until it has ended, whatever happens to the chat. */
export const Job = obj({
	id: str(),
	bot: SessionId,
	title: str({ min: 1, max: 120 }),
	state: JobState,
	/** Where things stand and what comes next, enough to go on after a fresh start. */
	note: str({ max: 4_000 }),
	/** The result, the reason, the question or what it sleeps for. */
	says: str({ max: 4_000 }),
	/** When to wake up. 0: it isn't asleep. */
	until: int(),
	/** The chat it was taken on in, when that isn't its own. */
	from: nullable(SessionId),
	/** The question in the Inbox: a key of its own, so it is asked once, and Roam's id for it. */
	question: str(),
	request: str(),
	made: int(),
	at: int(),
	/** Its own idea, taken on while people were away. It only goes on while they are. */
	own: bool(),
	/** The run that was looked at last, and how many in a row moved nothing. */
	run: int(),
	idle: int(),
});
export type Job = Static<typeof Job>;
export const JobChange = obj({
	id: str(),
	state: opt(JobState),
	note: opt(str({ max: 4_000 })),
	says: opt(str({ max: 4_000 })),
	until: opt(int()),
});
export type JobChange = Static<typeof JobChange>;

/** A turn for one of its jobs, in its own chat. */
export { JobTurn } from "./shared/roam-waits/worker.ts";

/** A job can't go on without an answer. */
export const Question = botsPlugin.request("question", {
	version: 1,
	input: obj({ job: str(), title: str(), question: str() }),
	answer: obj({ text: str({ min: 1, max: 4_000 }) }),
	raisedBy: "agents",
	answeredBy: { atLeast: editor },
	title: messages.message("question"),
	describe: ({ title }) => `Answer about "${title}"`,
});

/** What a turn of a bot was for. */
export const TurnKind = oneOf("person", "chat", "job", "woke", "rest");
export type TurnKind = Static<typeof TurnKind>;

/** A bot thinks a topic deserves a bot of its own. It is made once somebody says yes. */
export const Idea = obj({
	/** Also the key of everything made from it, so a retry makes nothing twice. */
	id: str(),
	bot: SessionId,
	name: BotName,
	about: About,
	/** For the person who decides, and for the new bot. */
	why: Why,
	/** Its chat, once there is one, so a retry makes no second one. */
	home: nullable(SessionId),
});
export type Idea = Static<typeof Idea>;
export const NewBot = botsPlugin.request("new-bot", {
	version: 1,
	input: obj({ name: BotName, about: About }),
	answer: obj({}),
	raisedBy: "agents",
	answeredBy: { atLeast: editor },
	title: messages.message("newBot"),
	describe: ({ name }) => `Make a bot called ${name}`,
});

/** What became of a suggestion. The bot reads it with its next turn. */
export const Told = botsPlugin.entry<{
	line: "made" | "declined";
	name: string;
}>("told");

/** A bot had nothing to say but a nod. */
export const BotReaction = botsPlugin.entry<{
	bot: SessionId;
	name: string;
	emoji: string;
}>("reaction");

/** What a bot says in somebody else's chat. */
export const BotPost = botsPlugin.entry<{
	bot: SessionId;
	text: string;
	/** It didn't call the chat's agent, so no turn began with it. */
	aside?: boolean;
}>("post");

export const People = obj({
	/** Somebody looks at the bot's own chat. */
	watching: bool(),
	/** Somebody uses its project. */
	around: bool(),
	/** Nobody asked for what it does right now. */
	own: bool(),
});

/** The server, for a session's own worker: as a chat that bots follow, and as a bot. */
export const Hub = botsPlugin.remote("hub", {
	version: 3,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: {
		/** The bots an agent here may tag, and how far each one that follows has been told. */
		here: method(
			obj({}),
			obj({
				bots: arr(Bot),
				follows: arr(obj({ bot: SessionId, seen: int() })),
			}),
		),
		/** Reachable bots with 'Talk with other agents' enabled (for a bot with it enabled). */
		bots: method(obj({}), arr(PeerBot)),
		/** Send a direct message to another reachable bot's home chat. */
		directMessage: method(
			obj({
				to: str({ min: 1, max: 128 }),
				message: str({ min: 1, max: 4_000 }),
				replyTo: opt(str({ max: 128 })),
			}),
			DirectMessageReceipt,
		),
		heard: method(
			obj({ lines: arr(Line), tags: arr(Tag), settled: bool() }),
			nul(),
		),
		answered: method(
			obj({ request: str(), text: str(), failed: bool() }),
			nul(),
		),
		/** Who is around while the bot works. Null while it works for another chat. */
		people: method(obj({}), nullable(People)),
		read: method(obj({ chat: opt(str()), before: opt(int()) }), str()),
		leave: method(obj({ chat: str() }), nul()),
		suggest: method(obj({ name: BotName, about: About, why: Why }), nul()),
		/** Its animated picture, in parts. The last one answers what its picture is then. */
		pet: method(obj({ data: str(), first: bool(), last: bool() }), str()),
		jobs: method(obj({}), arr(Job)),
		takeJob: method(obj({ title: str(), note: str() }), Job),
		/** Answers the job as it was before. */
		changeJob: method(JobChange, Job),
		/** The bot's turn ended. `moved`: it did something in it. */
		turnEnded: method(
			obj({
				run: int(),
				how: oneOf("answered", "stopped", "failed"),
				/** People's messages are waiting, so its jobs do too. */
				queued: bool(),
				moved: bool(),
				error: str(),
				kind: TurnKind,
				/** There is something new to read in its chat. */
				said: bool(),
			}),
			nul(),
		),
	},
});

/** Every job of the bots the person on the page may write to. */
export const JobsPage = botsPlugin.remote("jobs", {
	version: 2,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	/** `free`: bots that may work on their own ideas now. */
	state: { jobs: arr(Job), bots: arr(Bot), free: arr(SessionId) },
	methods: {
		cancel: method(obj({ id: str() }), nul()),
		/** The bot draws itself an animated picture. */
		draw: method(obj({ bot: SessionId }), nul()),
	},
});

export const Post = obj({
	bot: SessionId,
	name: str(),
	text: str(),
	request: str(),
	/** The chat's agent gets a turn for it. Otherwise it reads it with its next one. */
	wake: bool(),
});

/** Something that starts a turn of a bot without anybody typing. */
export const Turn = obj({
	/** Who the agent is told it comes from. */
	from: str(),
	text: str(),
	entry: obj({ kind: str(), data: unknown() }),
	request: str(),
});

/** The server's way into a bot's chat and those it follows. */
export const ChatWorker = botsPlugin.remote("chat-worker", {
	version: 4,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {},
	methods: {
		page: method(
			obj({ before: opt(int()) }),
			obj({ lines: arr(Line), older: nullable(int()) }),
		),
		/** Says something as a bot. */
		post: method(Post, bool()),
		welcome: method(obj({ text: str(), requestId: str() }), nul()),
		/** What the chat's own agent is called there. Empty: only Pi. */
		agent: method(obj({}), str()),
		/** What the bot runs on, for one it suggested. */
		model: method(obj({}), nullable(ModelChoice)),
		/** When the bot's folder changed, in ms, and how far back that is known. */
		folder: method(obj({}), obj({ times: arr(int()), known: int() })),
		/** Puts something in front of the bot that lives here, unless it is busy. `known`: it had just been told by the chat's agent. */
		turn: method(Turn, oneOf("started", "busy", "known")),
		/** The same without a turn. It reads it with its next one. */
		tell: method(Turn, nul()),
	},
});

export const BotsSettings = botsPlugin.remote("settings", {
	version: 2,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		globalRules: nullable(ThingId),
		bots: arr(obj({ session: SessionId, name: str(), thing: ThingId })),
	},
	methods: {},
});

/** The bots the person on the page may tag. */
export const Taggable = botsPlugin.remote("taggable", {
	version: 2,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { bots: arr(FacedBot) },
	methods: {
		/** An animated bot's sheet, by its name. */
		pet: method(obj({ name: str() }), bytes()),
	},
});

/** Held by a page while its person is looking at that chat. */
export const Watching = botsPlugin.remote(
	"watching",
	{
		version: 1,
		params: { session: SessionId },
		hostAddress: () => Server(),
		admission: obj({}),
		state: {},
	},
	{ linger: false },
);

/** The bots following a chat, for the people in it. */
export const Following = botsPlugin.remote("following", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		bots: arr(
			obj({
				session: SessionId,
				name: str(),
				face: str(),
				working: bool(),
				/** Its last turn for this chat failed. */
				failed: bool(),
			}),
		),
	},
	methods: { untag: method(obj({ bot: SessionId }), nul()) },
});
